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
