"""Announce the A1 DEFECT_TAXONOMY on the shared bus (ods.artifact.published).

I8 reads the taxonomy version that A1 publishes. The announcement reuses the
versioned descriptor (hash already checked by TaxonomyCatalog) and only adds a
fresh envelope, so every A1 start re-announces the same immutable artifact.
"""
from __future__ import annotations

import json
import logging
import uuid
from datetime import datetime
from typing import Any, Callable

from confluent_kafka import Producer

from .db import to_iso, utc_now
from .taxonomy import TaxonomyCatalog, _validate

LOG = logging.getLogger(__name__)
TOPIC = "ods.artifact.published"
DEFAULT_VERSION = "defects-a1-1.0.0"


def build_announcement(version: str = DEFAULT_VERSION, *, catalog: TaxonomyCatalog | None = None,
                       clock: Callable[[], datetime] = utc_now) -> dict[str, Any]:
    descriptor = (catalog or TaxonomyCatalog()).load(version).descriptor
    message = {
        "message_type": "event",
        "message_id": str(uuid.uuid4()),
        "schema": TOPIC,
        "schema_version": "1.0",
        "producer": "A1",
        "published_at": to_iso(clock()),
        "payload": dict(descriptor),
    }
    _validate("artifact-published.schema.json", message)
    return message


def announce(broker: str, version: str = DEFAULT_VERSION, *, producer_factory=Producer,
             clock: Callable[[], datetime] = utc_now, timeout: float = 10.0) -> dict[str, Any]:
    """Publish once and wait for the broker ack; raises if delivery is not confirmed."""
    message = build_announcement(version, clock=clock)
    producer = producer_factory({"bootstrap.servers": broker, "enable.idempotence": True, "acks": "all",
                                 "allow.auto.create.topics": False, "delivery.timeout.ms": int(timeout * 1000)})
    receipt: list[Any] = []
    producer.produce(TOPIC, key=message["payload"]["artifact_id"],
                     value=json.dumps(message, allow_nan=False).encode(),
                     on_delivery=lambda error, msg: receipt.append(error))
    if producer.flush(timeout) or not receipt or receipt[0] is not None:
        raise RuntimeError(f"anúncio da taxonomia não confirmado pelo broker: {receipt[0] if receipt else 'sem retorno'}")
    LOG.info("Taxonomia anunciada: topic=%s message_id=%s version=%s", TOPIC, message["message_id"], version)
    return message


class TaxonomyAnnouncer:
    """Runs announce() in the background and keeps the result for /health."""

    def __init__(self, broker: str, version: str = DEFAULT_VERSION, **kwargs) -> None:
        self.broker, self.version, self.kwargs = broker, version, kwargs
        self.status, self.detail = "DOWN", "Anúncio da taxonomia pendente."

    def run(self) -> None:
        try:
            message = announce(self.broker, self.version, **self.kwargs)
        except Exception as exc:  # o A1 segue no ar; o health mostra a falha
            self.status, self.detail = "DOWN", f"Anúncio da taxonomia falhou: {type(exc).__name__}: {exc}"
            LOG.warning(self.detail)
        else:
            self.status = "UP"
            self.detail = (f"{self.version} publicada em {TOPIC} às {message['published_at']} "
                           f"(message_id {message['message_id']}).")

    def health_snapshot(self) -> dict[str, str]:
        return {"name": "taxonomy", "status": self.status, "detail": self.detail}
