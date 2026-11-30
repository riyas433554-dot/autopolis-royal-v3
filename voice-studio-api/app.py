"""Voice Studio-compatible API backed by the lightweight Piper ONNX CPU engine."""
from __future__ import annotations

import io
import math
import os
import random
import sys
import threading
import wave
from array import array
from typing import Literal

from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field

MODEL_ID = os.getenv("PIPER_VOICE_MODEL", "en_US-lessac-medium")
MODEL_PATH = os.getenv("PIPER_VOICE_PATH", "/data/voices/en_US-lessac-medium.onnx")
VOICE_IDS = {
    "Bella": MODEL_ID,
    "default": MODEL_ID,
    "lessac": MODEL_ID,
    MODEL_ID: MODEL_ID,
}
_model = None
_model_lock = threading.Lock()
_synthesis_lock = threading.Lock()


class SpeechRequest(BaseModel):
    model: str = Field(default="piper-1.8.0", max_length=100)
    input: str = Field(min_length=1, max_length=12000)
    voice: str = Field(default="Bella", max_length=80)
    response_format: Literal["wav"] = "wav"


def _get_model():
    global _model
    if _model is None:
        with _model_lock:
            if _model is None:
                from piper import PiperVoice
                _model = PiperVoice.load(MODEL_PATH)
    return _model


def synthesize(text: str, voice: str = "Bella") -> bytes:
    text = str(text or "").strip()
    if not text:
        raise ValueError("input text is required")
    if not VOICE_IDS.get(str(voice or "").strip()):
        raise ValueError("unsupported Voice Studio voice; use Bella/default")
    buffer = io.BytesIO()
    with _synthesis_lock:
        _get_model().synthesize_wav(text, wave.open(buffer, "wb"))
    audio = buffer.getvalue()
    if len(audio) < 48 or not audio.startswith(b"RIFF") or b"WAVE" not in audio[:16]:
        raise RuntimeError("Piper returned an invalid or empty WAV")
    return audio


app = FastAPI(title="Autopolis Voice Studio API", version="1.1.0")


@app.get("/")
@app.get("/health")
def health():
    return {"ok": True, "service": "autopolis-voice-studio", "engine": "Piper ONNX CPU", "model": MODEL_ID}


@app.post("/v1/audio/speech")
def speech(body: SpeechRequest, authorization: str | None = Header(default=None)):
    expected = os.getenv("VOICE_STUDIO_API_KEY", "").strip()
    if not expected:
        raise HTTPException(status_code=503, detail="Voice Studio API key is not configured")
    if authorization != "Bearer " + expected:
        raise HTTPException(status_code=401, detail="Voice Studio bearer token required")
    if not body.input.strip():
        raise HTTPException(status_code=400, detail="input text is required")
    try:
        audio = synthesize(body.input, body.voice)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Voice Studio synthesis failed: " + str(exc)[:300]) from exc
    return Response(content=audio, media_type="audio/wav")


SFX_PRESETS = {"ui_click", "confirm", "error", "whoosh", "impact", "riser", "ambient"}


class SfxRequest(BaseModel):
    preset: Literal["ui_click", "confirm", "error", "whoosh", "impact", "riser", "ambient"] = "ui_click"
    duration_seconds: float = Field(default=1.0, ge=0.05, le=8.0)
    seed: int = Field(default=1, ge=0, le=2**32 - 1)


def synthesize_sfx(preset: str, duration_seconds: float = 1.0, seed: int = 1) -> bytes:
    """Create original, deterministic procedural game/UI SFX as mono PCM WAV."""
    if preset not in SFX_PRESETS:
        raise ValueError("unsupported SFX preset")
    duration = float(duration_seconds)
    if not 0.05 <= duration <= 8.0:
        raise ValueError("duration_seconds must be between 0.05 and 8")
    sample_rate = 44100
    count = max(1, int(sample_rate * duration))
    rng = random.Random(int(seed))
    samples = array("h")
    noise_state = 0.0
    for index in range(count):
        t = index / sample_rate
        p = index / max(1, count - 1)
        noise = rng.uniform(-1.0, 1.0)
        if preset == "ui_click":
            envelope = math.exp(-t * 65.0)
            freq = 1800.0 - 900.0 * p
            value = math.sin(2.0 * math.pi * freq * t) * envelope
        elif preset == "confirm":
            freq = 880.0 if t < 0.09 else 1320.0
            local_t = t if t < 0.09 else t - 0.10
            envelope = math.exp(-local_t * 24.0) if (t < 0.09 or 0.10 <= t < 0.24) else 0.0
            value = math.sin(2.0 * math.pi * freq * local_t) * envelope
        elif preset == "error":
            freq = 330.0 if t < duration * 0.45 else 220.0
            value = math.sin(2.0 * math.pi * freq * t) * math.exp(-t * 3.5)
        elif preset == "whoosh":
            noise_state = noise_state * 0.82 + noise * 0.18
            envelope = math.sin(math.pi * p) ** 1.6
            value = noise_state * envelope
        elif preset == "impact":
            noise_state = noise_state * 0.72 + noise * 0.28
            envelope = math.exp(-t * 22.0)
            value = 0.72 * noise_state * envelope + 0.45 * math.sin(2.0 * math.pi * (85.0 - 35.0 * p) * t) * math.exp(-t * 12.0)
        elif preset == "riser":
            noise_state = noise_state * 0.9 + noise * 0.1
            freq = 120.0 + 900.0 * p
            value = (0.35 * noise_state + 0.45 * math.sin(2.0 * math.pi * freq * t)) * (0.15 + 0.75 * p)
        else:
            mod = 0.65 + 0.35 * math.sin(2.0 * math.pi * 0.25 * t)
            value = mod * (0.55 * math.sin(2.0 * math.pi * 110.0 * t) + 0.12 * noise)
        sample = int(max(-1.0, min(1.0, value * 0.82)) * 32767)
        samples.append(sample)
    if sys.byteorder != "little":
        samples.byteswap()
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(sample_rate)
        output.writeframes(samples.tobytes())
    return buffer.getvalue()


def _require_voice_studio_auth(authorization: str | None) -> None:
    expected = os.getenv("VOICE_STUDIO_API_KEY", "").strip()
    if not expected:
        raise HTTPException(status_code=503, detail="Voice Studio API key is not configured")
    if authorization != "Bearer " + expected:
        raise HTTPException(status_code=401, detail="Voice Studio bearer token required")


@app.post("/v1/audio/sfx")
def sfx(body: SfxRequest, authorization: str | None = Header(default=None)):
    _require_voice_studio_auth(authorization)
    try:
        audio = synthesize_sfx(body.preset, body.duration_seconds, body.seed)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return Response(content=audio, media_type="audio/wav", headers={"X-Audio-Engine": "procedural-synth-v1"})
