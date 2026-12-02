"""Sprint 4: anúncio da taxonomia no barramento e transporte S5 (sem broker e sem banco)."""
import json
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from backend.s4_kafka import S4KafkaWorker, S5KafkaWorker
from backend.taxonomy import TaxonomyCatalog
from backend.taxonomy_announce import TOPIC, TaxonomyAnnouncer, announce, build_announcement

FIXED = datetime(2026, 12, 2, 12, 0, tzinfo=timezone.utc)


class ProducerDouble:
    def __init__(self, config, *, error=None, ack=True):
        self.config, self.error, self.ack, self.sent = config, error, ack, []

    def produce(self, topic, key, value, on_delivery):
        self.sent.append((topic, key, json.loads(value)))
        if self.ack:
            on_delivery(self.error, None)

    def flush(self, timeout):
        return 0


class ConsumerDouble:
    def __init__(self, config):
        self.config = config

    def close(self):
        pass


def test_announcement_carries_versioned_descriptor_with_fresh_envelope():
    first = build_announcement(clock=lambda: FIXED)
    second = build_announcement(clock=lambda: FIXED)
    descriptor = TaxonomyCatalog().load("defects-a1-1.0.0").descriptor

    assert first["schema"] == TOPIC and first["producer"] == "A1" and first["message_type"] == "event"
    assert first["payload"] == descriptor and first["payload"]["kind"] == "DEFECT_TAXONOMY"
    assert first["published_at"] == "2026-12-02T12:00:00.000Z"
    assert first["message_id"] != second["message_id"]


def test_announce_requires_broker_ack():
    producers = []

    def factory(config):
        producers.append(ProducerDouble(config))
        return producers[-1]

    message = announce("broker:9093", producer_factory=factory, clock=lambda: FIXED)
    topic, key, value = producers[0].sent[0]
    assert (topic, key, value) == (TOPIC, "defect-taxonomy-a1", message)
    assert producers[0].config["acks"] == "all"

    with pytest.raises(RuntimeError, match="não confirmado"):
        announce("broker:9093", producer_factory=lambda c: ProducerDouble(c, error="timeout"))
    with pytest.raises(RuntimeError, match="não confirmado"):
        announce("broker:9093", producer_factory=lambda c: ProducerDouble(c, ack=False))


def test_announcer_health_reports_success_and_failure():
    ok = TaxonomyAnnouncer("broker:9093", producer_factory=ProducerDouble)
    assert ok.health_snapshot()["status"] == "DOWN"
    ok.run()
    assert ok.health_snapshot()["status"] == "UP" and TOPIC in ok.health_snapshot()["detail"]

    failing = TaxonomyAnnouncer("broker:9093", producer_factory=lambda c: ProducerDouble(c, error="down"))
    failing.run()
    assert failing.health_snapshot()["status"] == "DOWN" and "falhou" in failing.health_snapshot()["detail"]

    unknown = TaxonomyAnnouncer("broker:9093", "defects-a1-9.9.9", producer_factory=ProducerDouble)
    unknown.run()
    assert unknown.health_snapshot()["status"] == "DOWN"


def test_s5_worker_uses_s5_topics_and_group():
    worker = S5KafkaWorker(SimpleNamespace(), "broker:9093",
                           consumer_factory=ConsumerDouble, producer_factory=ProducerDouble)
    assert worker.topics == ["ods.s5.metrics.reply"] and worker.command == "ods.s5.metrics.query"
    assert worker.consumer.config["group.id"] == "a1-s5-v1"
    assert worker.health_snapshot()["name"] == "s5"


def test_s4_worker_defaults_are_unchanged():
    worker = S4KafkaWorker(SimpleNamespace(), "broker:9093",
                           consumer_factory=ConsumerDouble, producer_factory=ProducerDouble)
    assert worker.topics == ["ods.s4.capture.reply", "ods.s4.clip"]
    assert worker.command == "ods.s4.capture.command"
    assert worker.consumer.config["group.id"] == "a1-s4-v1"
    assert worker.health_snapshot()["name"] == "s4"
