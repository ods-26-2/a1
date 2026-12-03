"""Wiring of the A1 services over one connection pool."""

from __future__ import annotations

import os

from dataclasses import dataclass
from datetime import datetime
from typing import Callable

from psycopg_pool import ConnectionPool

from .db import utc_now
from .ingestion import IngestionService
from .inspections import InspectionService, ReviewService
from .repository import InspectionRepository
from .taxonomy import TaxonomyCatalog
from .triage import PolicyCatalog, TriageService
from .p7 import P7Adapter
from .s4 import S4Adapter
from .s5 import S5Adapter
from .reports import ReportService


@dataclass(frozen=True)
class Services:
    repository: InspectionRepository
    ingestion: IngestionService
    inspections: InspectionService
    reviews: ReviewService
    p7: P7Adapter
    s4: S4Adapter
    s5: S5Adapter
    reports: ReportService


def build_services(
    pool: ConnectionPool, clock: Callable[[], datetime] = utc_now
) -> Services:
    taxonomy = TaxonomyCatalog()
    repository = InspectionRepository(pool)
    triage = TriageService(PolicyCatalog(), taxonomy)
    inspections = InspectionService(repository, taxonomy, clock)
    return Services(
        repository=repository,
        ingestion=IngestionService(repository, triage, clock),
        inspections=inspections,
        reviews=ReviewService(repository, inspections, clock),
        p7=P7Adapter(repository, clock),
        s4=S4Adapter(repository, clock,
                     # O S4 gera ~1 clipe a cada 10 s, em fila: prazo maior evita descartar clipes tardios.
                     timeout=float(os.getenv("S4_TIMEOUT_S", "30")),
                     strict_window=os.getenv("S4_STRICT_WINDOW", "1").strip() != "0",
                     media_proxy=bool(os.getenv("S4_MEDIA_BASE_URL", "").strip())),
        s5=S5Adapter(repository, clock),
        reports=ReportService(repository, inspections, clock),
    )
