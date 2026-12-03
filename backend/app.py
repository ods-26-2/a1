"""HTTP API v1 of the A1 backend (docs/contratos/a1-api.md).

Run with: uvicorn backend.app:create_app --factory --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import os
import asyncio
import threading
import urllib.error
import urllib.request
from contextlib import asynccontextmanager
from datetime import datetime
from typing import Annotated, Callable, Literal
from uuid import UUID, uuid4

import psycopg
from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from psycopg_pool import PoolTimeout
from pydantic import BaseModel, ConfigDict, StringConstraints

from .config import KafkaSettings, Settings
from .db import apply_schema, open_pool, to_iso, utc_now
from .services import Services, build_services
from .kafka_client import A1KafkaConsumer
from .s4_kafka import S4KafkaWorker, S5KafkaWorker
from .s5 import S5ContractError
from .taxonomy_announce import DEFAULT_VERSION, TaxonomyAnnouncer
from .inspection_search import InspectionSearch
from .reports import CauseRequest, ReportQuery, InspectionReportQuery, ReportLimitExceeded, render_report


API_PREFIX = "/api/v1"


class ReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Literal["CONFIRM", "SEND_TO_REVIEW", "CORRECT"]
    operator: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)
    ]
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
    status: Literal["APPROVED", "REJECTED", "REVIEW"] | None = None
    defect_class: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)] | None = None


class S5QueryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    period_start_at: str
    period_end_at: str
    granularity: Literal["1m", "15m", "1h", "1d"]
    event_type: str | None = None
    zone_id: str | None = None
    object_class: str | None = None


def _flag(name: str) -> bool:
    value = os.getenv(name, "0").strip().lower()
    if value not in {"0", "1", "false", "true"}:
        raise ValueError(f"{name} deve ser 0/1/false/true")
    return value in {"1", "true"}


def create_app(
    settings: Settings | None = None, *, clock: Callable[[], datetime] = utc_now,
    consumer_factory=None, s4_factory=None, s5_factory=None, announcer_factory=None,
) -> FastAPI:
    settings = settings or Settings.from_env()
    kafka_settings = KafkaSettings.from_env()
    s4_enabled = _flag("S4_ENABLED")
    s5_enabled = _flag("S5_ENABLED")
    announce_enabled = _flag("TAXONOMY_ANNOUNCE")

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        pool = open_pool(settings)
        kafka_consumer = None
        kafka_thread = None
        kafka_started = False
        s4_worker = s4_thread = None
        s5_worker = s5_thread = None
        try:
            apply_schema(pool)
            
            app.state.services = build_services(pool, clock)
            
            # Instancia o consumidor passando o serviço do banco de dados já existente
            kafka_consumer = (consumer_factory or A1KafkaConsumer)(
                ingestion_service=app.state.services.ingestion,
                settings=kafka_settings,
            )
            app.state.kafka_consumer = kafka_consumer
            
            # Executa o consumidor Kafka em uma thread separada para não bloquear o Uvicorn/FastAPI
            kafka_thread = threading.Thread(target=kafka_consumer.comecar_a_consumir, daemon=True)
            kafka_thread.start()
            kafka_started = True
            
            if s4_enabled:
                s4_worker = (s4_factory or S4KafkaWorker)(app.state.services.s4, kafka_settings.broker_url)
                s4_thread = threading.Thread(target=s4_worker.run, daemon=True)
                app.state.s4_worker = s4_worker
                s4_thread.start()
            if s5_enabled:
                s5_worker = (s5_factory or S5KafkaWorker)(app.state.services.s5, kafka_settings.broker_url)
                s5_thread = threading.Thread(target=s5_worker.run, daemon=True)
                app.state.s5_worker = s5_worker
                s5_thread.start()
            if announce_enabled:
                announcer = (announcer_factory or TaxonomyAnnouncer)(
                    kafka_settings.broker_url, os.getenv("TAXONOMY_VERSION", DEFAULT_VERSION))
                app.state.taxonomy_announcer = announcer
                threading.Thread(target=announcer.run, daemon=True).start()
            yield
        finally:
            # Encerramento limpo e fecho da BD
            if s4_worker:
                s4_worker.parar()
            if s5_worker:
                s5_worker.parar()
            if kafka_consumer:
                kafka_consumer.parar() # Pode chamar o shutdown do Kafka aqui
            if s4_thread:
                await asyncio.to_thread(s4_thread.join, kafka_settings.shutdown_timeout)
                if s4_thread.is_alive():
                    raise RuntimeError("Adaptador S4 não encerrou; pool mantido aberto para persistência em andamento.")
            if s5_thread:
                await asyncio.to_thread(s5_thread.join, kafka_settings.shutdown_timeout)
                if s5_thread.is_alive():
                    raise RuntimeError("Adaptador S5 não encerrou; pool mantido aberto para persistência em andamento.")
            if kafka_started:
                await asyncio.to_thread(
                    kafka_thread.join, kafka_settings.shutdown_timeout
                )
                if kafka_thread.is_alive():
                    raise RuntimeError(
                        "Consumidor Kafka não encerrou no prazo; pool mantido aberto "
                        "para não interromper persistência em andamento."
                    )
            pool.close()

    app = FastAPI(title="A1 — API de inspeção", version="1.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
    )

    def services(request: Request) -> Services:
        return request.app.state.services

    @app.exception_handler(psycopg.OperationalError)
    @app.exception_handler(PoolTimeout)
    async def database_unavailable(request: Request, exc: Exception) -> JSONResponse:
        return JSONResponse({"detail": "Banco de dados do A1 indisponível."}, status_code=503)

    @app.exception_handler(ReportLimitExceeded)
    async def report_limit(request: Request, exc: Exception) -> JSONResponse:
        return JSONResponse({"detail": str(exc)}, status_code=422)

    @app.exception_handler(psycopg.errors.QueryCanceled)
    async def report_timeout(request: Request, exc: Exception) -> JSONResponse:
        return JSONResponse({"detail": "Consulta excedeu o prazo; reduza o período/filtros."}, status_code=503)

    @app.get(f"{API_PREFIX}/health")
    def health(request: Request) -> dict:
        try:
            services(request).repository.ping()
            database = {"name": "database", "status": "UP", "detail": "PostgreSQL acessível."}
        except (psycopg.Error, PoolTimeout) as exc:
            database = {
                "name": "database",
                "status": "DOWN",
                "detail": f"PostgreSQL inacessível: {type(exc).__name__}.",
            }
        subscriber = request.app.state.kafka_consumer.health_snapshot()
        s4 = (request.app.state.s4_worker.health_snapshot() if s4_enabled else {
            "name": "s4", "status": "DOWN",
            "detail": "Adaptador S4 desativado; habilitação explícita por S4_ENABLED=1.",
        })
        s5 = (request.app.state.s5_worker.health_snapshot() if s5_enabled else {
            "name": "s5", "status": "DOWN",
            "detail": "Adaptador S5 desativado; habilitação explícita por S5_ENABLED=1.",
        })
        # O anúncio da taxonomia é informativo: não muda o status geral do A1.
        extra = [request.app.state.taxonomy_announcer.health_snapshot()] if announce_enabled else []
        return {
            "status": "ONLINE" if database["status"] == "UP" and subscriber["status"] == "UP"
            and (not s4_enabled or s4["status"] == "UP") and (not s5_enabled or s5["status"] == "UP") else "DEGRADED",
            "mode": "REAL",
            "checked_at": to_iso(clock()),
            "components": [
                {"name": "api-a1", "status": "UP", "detail": "Backend A1."},
                database,
                subscriber,
                s4,
                s5,
                *extra,
            ],
        }   

    @app.get(f"{API_PREFIX}/reports/{{kind}}")
    def aggregate_report(kind: Literal["recurrence", "causes"], request: Request,
                         filters: Annotated[ReportQuery, Query()]):
        return render_report(services(request).reports.aggregate(kind, filters), filters.file_format)

    @app.get(f"{API_PREFIX}/inspections/{{inspection_id}}/report")
    def inspection_report(inspection_id: str, request: Request,
                          options: Annotated[InspectionReportQuery, Query()]):
        report = services(request).reports.inspection(inspection_id)
        if report is None: raise HTTPException(404, "Inspeção não encontrada.")
        return render_report(report, options.file_format)

    @app.post(f"{API_PREFIX}/inspections/{{inspection_id}}/causes", status_code=201)
    def record_cause(inspection_id: str, body: CauseRequest, request: Request):
        cause = services(request).reports.record_cause(inspection_id, body)
        if cause is None: raise HTTPException(404, "Inspeção não encontrada.")
        return cause

    @app.get(f"{API_PREFIX}/inspections")
    def search_inspections(request: Request, filters: Annotated[InspectionSearch, Query()]) -> dict:
        return services(request).inspections.search(filters)

    @app.get(f"{API_PREFIX}/inspections/current")
    def current_inspection(request: Request):
        view = services(request).inspections.current()
        if view is None:
            return Response(status_code=204)
        return view

    @app.get(f"{API_PREFIX}/inspections/review-queue")
    def review_queue(request: Request, limit: Annotated[int, Query(ge=1, le=100)] = 50,
                     offset: Annotated[int, Query(ge=0)] = 0) -> dict:
        return services(request).inspections.queue(limit=limit, offset=offset)

    @app.get(f"{API_PREFIX}/inspections/{{inspection_id}}/review-options")
    def review_options(inspection_id: str, request: Request) -> dict:
        options = services(request).inspections.review_options(inspection_id)
        if options is None:
            raise HTTPException(404, "Inspeção não encontrada.")
        return options

    @app.get(f"{API_PREFIX}/inspections/{{inspection_id}}")
    def get_inspection(inspection_id: str, request: Request) -> dict:
        view = services(request).inspections.get(inspection_id)
        if view is None:
            raise HTTPException(404, f"Inspeção {inspection_id} não encontrada.")
        return view

    @app.get(f"{API_PREFIX}/inspections/{{inspection_id}}/history")
    def inspection_history(inspection_id: str, request: Request) -> dict:
        history = services(request).inspections.history(inspection_id)
        if history is None:
            raise HTTPException(404, f"Inspeção {inspection_id} não encontrada.")
        return history

    @app.post(f"{API_PREFIX}/metrics/s5/queries", status_code=202)
    def create_s5_query(body: S5QueryRequest, request: Request) -> dict:
        """Registra a consulta EVENT ao S5; o worker S5 envia e grava a reply correlacionada."""
        try:
            row = services(request).s5.request(query_id=str(uuid4()), **body.model_dump())
        except S5ContractError as exc:
            raise HTTPException(422, str(exc)) from exc
        return _s5_view(row)

    @app.get(f"{API_PREFIX}/evidence/{{clip_id}}/media")
    def evidence_media(clip_id: str, request: Request) -> Response:
        """Repassa a mídia de um clipe S4 conhecido pelo A1 (HTTPS na mesma origem do front)."""
        base = os.getenv("S4_MEDIA_BASE_URL", "").strip().rstrip("/")
        try:
            clip = str(UUID(clip_id))
        except ValueError:
            raise HTTPException(404, "Clipe não encontrado.")
        if not base:
            raise HTTPException(404, "Mídia do S4 não configurada (S4_MEDIA_BASE_URL).")
        with services(request).repository.pool.connection() as conn:
            known = conn.execute("SELECT 1 FROM evidence WHERE clip_id=%s AND state='AVAILABLE'", (clip,)).fetchone()
        if known is None:
            raise HTTPException(404, "Clipe não encontrado.")
        try:
            with urllib.request.urlopen(f"{base}/api/v1/clips/{clip}/media", timeout=15) as upstream:
                body = upstream.read(50 * 1024 * 1024 + 1)
                kind = upstream.headers.get("Content-Type", "application/octet-stream")
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise HTTPException(502, f"S4 não entregou a mídia: {exc}") from exc
        if len(body) > 50 * 1024 * 1024:
            raise HTTPException(502, "Mídia do S4 acima de 50 MB.")
        return Response(body, media_type=kind, headers={"Cache-Control": "private, max-age=300"})

    @app.get(f"{API_PREFIX}/metrics/s5/queries/{{query_id}}")
    def get_s5_query(query_id: str, request: Request) -> dict:
        row = services(request).s5.get(query_id)
        if row is None:
            raise HTTPException(404, "Consulta S5 não encontrada.")
        return _s5_view(row)

    @app.post(f"{API_PREFIX}/inspections/{{inspection_id}}/reviews", status_code=201)
    def submit_review(inspection_id: str, body: ReviewRequest, request: Request) -> dict:
        try:
            receipt = services(request).reviews.submit(inspection_id, **body.model_dump())
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        if receipt is None:
            raise HTTPException(404, f"Inspeção {inspection_id} não encontrada.")
        return receipt

    return app


def _s5_view(row) -> dict:
    return {"query_id": str(row["query_id"]), "status": row["status"], "query": row["envelope"]["payload"],
            "response": row["response"], "created_at": to_iso(row["created_at"]),
            "deadline_at": to_iso(row["deadline_at"])}
