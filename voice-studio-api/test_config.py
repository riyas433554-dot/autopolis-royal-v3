import importlib.util
from pathlib import Path


def load_app_module():
    path = Path(__file__).with_name("app.py")
    spec = importlib.util.spec_from_file_location("voice_studio_app_under_test", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_default_piper_voice_uses_low_memory_model(monkeypatch):
    monkeypatch.delenv("PIPER_VOICE_MODEL", raising=False)
    monkeypatch.delenv("PIPER_VOICE_PATH", raising=False)
    module = load_app_module()
    assert module.MODEL_ID == "en_US-lessac-low"
    assert module.MODEL_PATH == "/data/voices/en_US-lessac-low.onnx"
    assert module.VOICE_IDS["default"] == module.MODEL_ID


def test_readiness_warms_piper_model(monkeypatch):
    module = load_app_module()
    calls = []
    monkeypatch.setattr(module, "_get_model", lambda: calls.append("loaded"))
    result = module.readiness()
    assert result["ok"] is True
    assert result["ready"] is True
    assert result["model"] == module.MODEL_ID
    assert calls == ["loaded"]


def test_readiness_returns_503_when_model_cannot_load(monkeypatch):
    from fastapi import HTTPException
    module = load_app_module()

    def fail_load():
        raise RuntimeError("model file missing")

    monkeypatch.setattr(module, "_get_model", fail_load)
    try:
        module.readiness()
    except HTTPException as exc:
        assert exc.status_code == 503
    else:
        raise AssertionError("readiness must fail when Piper cannot load")
