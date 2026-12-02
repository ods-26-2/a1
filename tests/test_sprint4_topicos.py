"""Sprint 4: A1 consome ods.industria.defeito_classificado e ods.i8.piece_analysis (B1)."""
import copy
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from confluent_kafka import KafkaError
from jsonschema import Draft202012Validator, FormatChecker

from backend.config import DEFAULT_KAFKA_TOPICS, KafkaSettings
from backend.contracts import ContractValidationError, validate_piece_analysis
from backend.kafka_client import A1KafkaConsumer
from test_kafka_transport import ConsumerDouble, IngestionDouble, Message

ROOT = Path(__file__).resolve().parents[1]
B1_SCHEMA = json.loads((ROOT / "shared/schemas/b1/I8/pieceAnalysisEvent.schema.json").read_text(encoding="utf-8"))
I8_EVENT = json.loads((ROOT / "shared/mocks/b1/i8-piece-analysis-servico-i8.json").read_text(encoding="utf-8"))


def b1_errors(event):
    return list(Draft202012Validator(B1_SCHEMA, format_checker=FormatChecker()).iter_errors(event))


@pytest.mark.parametrize("env,expected", [
    ({}, DEFAULT_KAFKA_TOPICS),
    ({"KAFKA_TOPIC": "ods.industria.defeito_classificado"}, ("ods.industria.defeito_classificado",)),
    ({"KAFKA_TOPICS": " ods.i8.piece_analysis , ,outro", "KAFKA_TOPIC": "ignorado"},
     ("ods.i8.piece_analysis", "outro")),
])
def test_topics_from_env_keep_kafka_topic_compatibility(monkeypatch, env, expected):
    for name in ("KAFKA_TOPICS", "KAFKA_TOPIC"):
        monkeypatch.delenv(name, raising=False)
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    settings = KafkaSettings.from_env()
    assert settings.topics == expected and settings.topic == expected[0]


def test_single_topic_settings_and_invalid_lists():
    assert KafkaSettings(topic="x").topics == ("x",)
    with pytest.raises(ValueError):
        KafkaSettings(topics=("a", "a"))
    with pytest.raises(ValueError):
        KafkaSettings(topics=("a", " "))


class TopicsDouble(ConsumerDouble):
    existing = ()

    def list_topics(self, **kwargs):
        return SimpleNamespace(brokers={1: object()}, topics={
            name: SimpleNamespace(error=None) for name in self.existing})


class ErrorMessage(Message):
    def error(self):
        return KafkaError(KafkaError.UNKNOWN_TOPIC_OR_PART)


def worker_for(existing, messages=()):
    trace, clients = [], []
    settings = KafkaSettings(topics=DEFAULT_KAFKA_TOPICS, retry_attempts=3,
                             retry_initial=.001, retry_max=.002)

    def factory(config):
        client = TopicsDouble(config, trace, messages)
        client.existing = existing
        clients.append(client)
        return client
    worker = A1KafkaConsumer(IngestionDouble(trace), settings=settings, consumer_factory=factory)
    clients[0].stop = worker.parar
    return worker, clients[0]


def test_subscribes_both_topics_and_tolerates_missing_new_topic():
    worker, client = worker_for(("ods.industria.defeito_classificado",), [ErrorMessage(), Message()])
    snapshots = []
    original = client.poll
    client.poll = lambda timeout: snapshots.append(worker.health_snapshot()) or original(timeout)
    worker.comecar_a_consumir()
    assert client.topics == list(DEFAULT_KAFKA_TOPICS)
    assert all(s["status"] == "UP" for s in snapshots[:3])
    assert "Ausente no broker: ods.i8.piece_analysis" in snapshots[-1]["detail"]
    assert client.commits == [0]


def test_health_down_when_no_configured_topic_exists():
    worker, client = worker_for((), [Message()])
    snapshots = []
    original = client.poll
    client.poll = lambda timeout: snapshots.append(worker.health_snapshot()) or original(timeout)
    worker.comecar_a_consumir()
    assert snapshots[0]["status"] == "DOWN" and "indisponíveis" in snapshots[0]["detail"]


def test_i8_service_event_passes_b1_and_a1():
    assert not b1_errors(I8_EVENT)
    assert validate_piece_analysis(I8_EVENT) == I8_EVENT
    assert validate_piece_analysis(I8_EVENT, strict_publisher=True) == I8_EVENT


def test_b1_message_without_schema_version_is_read_as_1_0():
    event = copy.deepcopy(I8_EVENT)
    del event["schema_version"]
    assert not b1_errors(event)
    assert validate_piece_analysis(event)["schema_version"] == "1.0"
    assert "schema_version" not in event
    with pytest.raises(ContractValidationError):
        validate_piece_analysis(event, strict_publisher=True)


def test_b1_minimum_without_professor_envelope_is_rejected():
    event = {key: I8_EVENT[key] for key in ("schema", "message_id", "message_type", "producer",
                                            "source_id", "artifact_version", "payload")}
    assert not b1_errors(event)
    with pytest.raises(ContractValidationError):
        validate_piece_analysis(event)


@pytest.mark.parametrize("path", sorted((ROOT / "shared/mocks/6c/valid").glob("i8-piece-*.json")))
def test_legacy_1_0_mocks_are_b1_valid(path):
    assert not b1_errors(json.loads(path.read_text(encoding="utf-8")))
