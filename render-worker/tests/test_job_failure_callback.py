import main


class FakeResponse:
    status_code = 200

    def raise_for_status(self):
        return None

    def json(self):
        return {"ok": True, "status": "failed"}


def test_failed_render_updates_job_and_notifies_autopolis(monkeypatch, tmp_path, caplog):
    monkeypatch.setattr(main, "DB_PATH", str(tmp_path / "render-worker.sqlite"))
    main.init_db()
    payload = {
        "task_id": 42,
        "callback_url": "https://autopolis-royal-v3.onrender.com/api/video-render-callback",
    }
    job_id, status = main.enqueue_job("test-failure-callback", payload)
    assert status == "queued"

    monkeypatch.setenv("VIDEO_RENDERER_CALLBACK_TOKEN", "test-callback-token")

    def fail_render(_job_id):
        raise RuntimeError("provider quota exhausted")

    monkeypatch.setattr(main, "render_and_callback", fail_render)
    calls = []

    def fake_post(url, **kwargs):
        calls.append((url, kwargs))
        return FakeResponse()

    monkeypatch.setattr(main.requests, "post", fake_post)

    assert main.process_next_job() is True
    job = main.get_job(job_id)
    assert job["status"] == "failed"
    assert "provider quota exhausted" in job["error"]
    assert calls, "failed render must notify the durable Autopolis job record"
    assert "Render job failed" in caplog.text
    callback_url, request = calls[0]
    assert callback_url == payload["callback_url"]
    assert request["headers"]["authorization"] == "Bearer test-callback-token"
    assert request["json"]["job_id"] == job_id
    assert request["json"]["task_id"] == 42
    assert request["json"]["qc_passed"] is False
    assert "provider quota exhausted" in request["json"]["error"]
