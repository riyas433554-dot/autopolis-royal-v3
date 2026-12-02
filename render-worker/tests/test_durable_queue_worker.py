import json
import sqlite3

import main


class FakeQueueClient:
    enabled = True

    def __init__(self, message=None):
        self.message = message
        self.claims = 0
        self.heartbeats = []
        self.acks = []

    def claim(self):
        self.claims += 1
        message, self.message = self.message, None
        return message

    def heartbeat(self, message_id):
        self.heartbeats.append(message_id)
        return True

    def ack(self, message_id):
        self.acks.append(message_id)
        return True


def make_message(msg_id=41, job_id="durable-job-41"):
    return {
        "msg_id": msg_id,
        "read_ct": 1,
        "message": {
            "job_id": job_id,
            "task_id": 91,
            "job_created_at": 1796140800,
            "payload": {
                "task_id": 91,
                "callback_url": "https://autopolis.example/api/video-render-callback",
                "private_test": False,
            },
        },
    }


def test_claimed_message_is_hydrated_into_local_cache_with_stable_job_identity(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "DB_PATH", str(tmp_path / "worker.sqlite"))
    main.init_db()

    job_id, status = main.cache_claimed_job(make_message())
    job = main.get_job(job_id)

    assert job_id == "durable-job-41"
    assert status == "running"
    assert job["task_id"] == 91
    assert job["created_at"] == 1796140800
    assert json.loads(job["payload"])["callback_url"].endswith("/video-render-callback")


def test_process_next_job_uses_durable_claim_and_archives_only_after_callback_success(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "DB_PATH", str(tmp_path / "worker.sqlite"))
    main.init_db()
    queue = FakeQueueClient(make_message())
    monkeypatch.setattr(main, "DurableQueueClient", lambda: queue)
    rendered = []
    monkeypatch.setattr(main, "render_and_callback", lambda job_id: rendered.append(job_id) or {"video_url": "https://media.example/video.mp4"})

    assert main.process_next_job() is True
    job = main.get_job("durable-job-41")

    assert rendered == ["durable-job-41"]
    assert job["status"] == "done"
    assert queue.acks == [41]


def test_completed_local_cache_retries_callback_then_archives_redelivered_message(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "DB_PATH", str(tmp_path / "worker.sqlite"))
    main.init_db()
    message = make_message()
    job_id, _ = main.cache_claimed_job(message)
    with sqlite3.connect(main.DB_PATH) as db:
        db.execute(
            "update jobs set status='done',result=? where job_id=?",
            (json.dumps({"video_url": "https://media.example/video.mp4"}), job_id),
        )
    queue = FakeQueueClient(message)
    monkeypatch.setattr(main, "DurableQueueClient", lambda: queue)
    retried = []
    monkeypatch.setattr(main, "retry_callback_for_job", lambda value: retried.append(value) or {"ok": True})

    assert main.process_next_job() is True
    assert retried == [job_id]
    assert queue.acks == [41]


def test_durable_cached_job_waits_for_pgmq_redelivery_after_worker_restart(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "DB_PATH", str(tmp_path / "worker.sqlite"))
    main.init_db()
    job_id, _ = main.cache_claimed_job(make_message())
    with sqlite3.connect(main.DB_PATH) as db:
        db.execute("update jobs set status='queued' where job_id=?", (job_id,))
    queue = FakeQueueClient(None)
    monkeypatch.setattr(main, "DurableQueueClient", lambda: queue)
    rendered = []
    monkeypatch.setattr(main, "render_and_callback", lambda value: rendered.append(value) or {})

    assert main.process_next_job() is False
    assert rendered == []
def test_private_test_payload_pins_motion_graphics_provider(monkeypatch):
    monkeypatch.setenv("VIDEO_RENDER_PROVIDER", "hf_zerogpu")
    assert main._render_provider_for_payload({"private_test": True}) == "motion_graphics"
    assert main._render_provider_for_payload({"private_test": True, "render_provider": "motion_graphics"}) == "motion_graphics"


def test_private_test_payload_rejects_public_hf_provider():
    import pytest
    with pytest.raises(RuntimeError, match="restricted to motion_graphics"):
        main._render_provider_for_payload({"private_test": True, "render_provider": "hf_zerogpu"})

