import pytest
import requests

import durable_queue
from durable_queue import DurableQueueClient


class FakeResponse:
    def __init__(self, status_code=200, body=None):
        self.status_code = status_code
        self._body = body or {}
        self.ok = 200 <= status_code < 300

    def json(self):
        return self._body

    @property
    def text(self):
        return "fake response"


class FakeHttp:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def post(self, url, **kwargs):
        self.calls.append((url, kwargs))
        result = self.responses.pop(0)
        if isinstance(result, Exception):
            raise result
        return result


def test_claim_uses_internal_api_token_and_returns_pgmq_message():
    message = {"msg_id": 22, "read_ct": 1, "message": {"job_id": "render-22"}}
    http = FakeHttp([FakeResponse(body={"ok": True, "message": message})])
    client = DurableQueueClient(
        api_url="https://autopolis.example/api/video-render-queue",
        token="internal-token",
        http=http,
        feature_enabled=True,
    )

    assert client.claim() == message
    url, request = http.calls[0]
    assert url == "https://autopolis.example/api/video-render-queue"
    assert request["headers"]["authorization"] == "Bearer internal-token"
    assert request["json"] == {"action": "claim"}


def test_empty_claim_returns_none():
    http = FakeHttp([FakeResponse(body={"ok": True, "message": None})])
    client = DurableQueueClient("https://autopolis.example/api/video-render-queue", "token", http, feature_enabled=True)
    assert client.claim() is None


def test_heartbeat_and_ack_use_message_id():
    http = FakeHttp([
        FakeResponse(body={"ok": True, "extended": True}),
        FakeResponse(body={"ok": True, "acknowledged": True}),
    ])
    client = DurableQueueClient("https://autopolis.example/api/video-render-queue", "token", http, feature_enabled=True)

    assert client.heartbeat(22) is True
    assert client.ack(22) is True
    assert [call[1]["json"] for call in http.calls] == [
        {"action": "heartbeat", "message_id": 22},
        {"action": "ack", "message_id": 22},
    ]


def test_missing_configuration_disables_durable_queue_without_exposing_credentials():
    client = DurableQueueClient("", "", FakeHttp([]))
    assert client.enabled is False
    with pytest.raises(RuntimeError, match="not configured"):
        client.claim()


def test_http_errors_fail_closed():
    http = FakeHttp([FakeResponse(status_code=503, body={"error": "unavailable"})])
    client = DurableQueueClient("https://autopolis.example/api/video-render-queue", "token", http, feature_enabled=True)
    with pytest.raises(RuntimeError, match="HTTP 503"):
        client.claim()


def test_invalid_queue_message_is_rejected():
    http = FakeHttp([FakeResponse(body={"ok": True, "message": {"msg_id": 22, "message": []}})])
    client = DurableQueueClient("https://autopolis.example/api/video-render-queue", "token", http, feature_enabled=True)
    with pytest.raises(RuntimeError, match="invalid queue message"):
        client.claim()


def test_default_api_url_is_derived_from_autopolis_public_url(monkeypatch):
    monkeypatch.setenv("AUTOPOLIS_PUBLIC_URL", "https://autopolis.example/")
    monkeypatch.setenv("VIDEO_RENDERER_TOKEN", "internal-token")
    monkeypatch.setenv("VIDEO_RENDER_PGMQ_ENABLED", "true")
    client = DurableQueueClient()
    assert client.api_url == "https://autopolis.example/api/video-render-queue"
    assert client.enabled is True


def test_feature_flag_disabled_keeps_legacy_worker_mode(monkeypatch):
    monkeypatch.setenv("AUTOPOLIS_PUBLIC_URL", "https://autopolis.example")
    monkeypatch.setenv("VIDEO_RENDERER_TOKEN", "internal-token")
    monkeypatch.setenv("VIDEO_RENDER_PGMQ_ENABLED", "false")
    client = DurableQueueClient()
    assert client.enabled is False


def test_claim_retries_transient_tls_failure(monkeypatch):
    monkeypatch.setattr(durable_queue.time, "sleep", lambda _delay: None)
    message = {"msg_id": 31, "read_ct": 1, "message": {"job_id": "render-31"}}
    http = FakeHttp([
        requests.exceptions.SSLError("unexpected EOF while reading"),
        FakeResponse(body={"ok": True, "message": message}),
    ])
    client = DurableQueueClient(
        "https://autopolis.example/api/video-render-queue",
        "token",
        http,
        feature_enabled=True,
    )

    assert client.claim() == message
    assert len(http.calls) == 2
