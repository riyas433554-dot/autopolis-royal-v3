import asyncio
import base64
import hmac
import hashlib
import json
import logging
import math
import re
import textwrap
import os
import shutil
import sqlite3
import subprocess
import tempfile
import threading
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal
from urllib.parse import quote, urlparse
import ipaddress
import socket

import requests
from gradio_client import Client
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field, HttpUrl, ValidationInfo, field_validator
from provider_router import resolve_render_provider
from durable_queue import DurableQueueClient
from video_adapters import run_blender_adapter, run_ffmpeg_editor_adapter

DB_PATH = os.getenv("RENDER_WORKER_DB", "/data/render-worker.sqlite")
AI_STUDIO_URL = os.getenv("AI_VIDEO_STUDIO_URL", "http://127.0.0.1:7860").rstrip("/")
MAX_VIDEO_BYTES = 100 * 1024 * 1024
MAX_SOURCE_BYTES = 1024 * 1024 * 1024

logger = logging.getLogger("autopolis.render-worker")


class RenderJobRequest(BaseModel):
    task_id: int = Field(gt=0)
    title: str = Field(min_length=1, max_length=100)
    description: str = Field(default="", max_length=5000)
    deliverable_type: Literal["video", "reel", "anime", "movie"]
    script: str = Field(min_length=1, max_length=120000)
    profile: str = Field(default="cinematic", max_length=40)
    video_pipeline: Literal["anime", "cinematic", "3d", "explainer", "talking-head", "motion-graphics", "editing"] = "cinematic"
    resolution: Literal["source", "720p", "1080p", "1440p"] = "source"
    callback_url: HttpUrl
    private_test: bool = False
    reference_url: HttpUrl | None = None
    render_engine: str = Field(default="wan-zerogpu", max_length=80)
    recipe: str = Field(default="cinematic-wan-zerogpu", max_length=120)
    provider_policy: Literal["free_self_hosted_only"] = "free_self_hosted_only"
    allow_paid_providers: bool = False
    source_media: list[str] = Field(default_factory=list, max_length=20)
    clips: list[dict] = Field(default_factory=list, max_length=20)
    subtitles_path: str | None = Field(default=None, max_length=500)
    audio_mix_path: str | None = Field(default=None, max_length=500)
    audio_mix_volume: float = Field(default=0.2, ge=0, le=1)

    @field_validator("allow_paid_providers")
    @classmethod
    def reject_paid_provider_opt_in(cls, value: bool) -> bool:
        if value:
            raise ValueError("Paid video providers are disabled by the free-only policy")
        return False

    @field_validator("reference_url")
    @classmethod
    def require_public_https_reference(cls, value):
        if value is None:
            return value
        parsed = urlparse(str(value))
        host = (parsed.hostname or "").lower()
        if parsed.scheme != "https" or parsed.username or parsed.password or not host:
            raise ValueError("reference_url must be a public, credential-free HTTPS URL")
        if host == "localhost" or host.endswith(".localhost") or host.endswith(".local"):
            raise ValueError("reference_url must be a public, credential-free HTTPS URL")
        try:
            address = ipaddress.ip_address(host)
            if not address.is_global:
                raise ValueError("reference_url must be a public, credential-free HTTPS URL")
        except ValueError:
            if host.replace(".", "").isdigit():
                raise ValueError("reference_url must be a public, credential-free HTTPS URL")
        return value

    @field_validator("title", "script")
    @classmethod
    def reject_blank_text(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("value must not be blank")
        return value

    @field_validator("resolution")
    @classmethod
    def require_enabled_high_resolution_provider(cls, value: str, info: ValidationInfo) -> str:
        pipeline = info.data.get("video_pipeline", "cinematic")
        if pipeline in {"motion-graphics", "explainer", "3d", "editing", "anime"}:
            return value
        provider = "hf_zerogpu" if pipeline == "anime" else os.getenv("VIDEO_RENDER_PROVIDER", "hf_zerogpu").strip().lower()
        ltx_enabled = os.getenv("LTX_ZEROGPU_ENABLED", "false").strip().lower() in {"1", "true", "yes"}
        agnes_enabled = os.getenv("AGNES_VIDEO_ENABLED", "false").strip().lower() in {"1", "true", "yes"}
        resolve_render_provider(
            provider,
            value,
            ltx_enabled=ltx_enabled,
            agnes_enabled=agnes_enabled,
            agnes_api_key_present=bool(os.getenv("AGNES_API_KEY", "").strip()),
        )
        return value


class AudioPreviewRequest(BaseModel):
    task_id: int = Field(gt=0)
    script: str = Field(min_length=1, max_length=4000)
    voice: str | None = Field(default=None, max_length=80)

    @field_validator("script")
    @classmethod
    def reject_blank_audio_script(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("script must not be blank")
        return value.strip()


def init_db():
    Path(DB_PATH).parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(DB_PATH) as db:
        db.execute("""
            create table if not exists jobs (
                job_id text primary key,
                idempotency_key text not null unique,
                task_id integer not null,
                payload text not null,
                status text not null,
                result text,
                error text,
                created_at integer not null,
                updated_at integer not null
            )
        """)
        db.execute("create index if not exists jobs_status_created on jobs(status, created_at)")
        # A process restart can interrupt an in-flight render. Requeue it instead of
        # leaving the local SQLite job permanently stuck in "running".
        db.execute(
            "update jobs set status='queued',result=null,error=null,updated_at=? where status='running'",
            (int(time.time()),),
        )


def authorized(auth: str | None) -> bool:
    expected = os.getenv("VIDEO_RENDERER_TOKEN", "")
    return bool(expected and auth and hmac.compare_digest(auth, "Bearer " + expected))


def check_callback_url(value: str) -> str:
    from urllib.parse import urlparse
    parsed = urlparse(value)
    local_http = parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1"}
    if parsed.scheme != "https" and not local_http:
        raise ValueError("callback_url must use HTTPS")
    if parsed.username or parsed.password:
        raise ValueError("callback_url must not contain credentials")
    return value


def get_job(job_id: str):
    with sqlite3.connect(DB_PATH) as db:
        db.row_factory = sqlite3.Row
        row = db.execute("select * from jobs where job_id=?", (job_id,)).fetchone()
        return dict(row) if row else None


def enqueue_job(idempotency_key: str, payload: dict):
    now = int(time.time())
    with sqlite3.connect(DB_PATH) as db:
        db.row_factory = sqlite3.Row
        existing = db.execute("select * from jobs where idempotency_key=?", (idempotency_key,)).fetchone()
        if existing:
            if existing["status"] == "failed":
                db.execute("update jobs set status='queued',error=null,updated_at=? where job_id=?", (now, existing["job_id"]))
                return existing["job_id"], "queued"
            return existing["job_id"], existing["status"]
        job_id = str(uuid.uuid4())
        db.execute(
            "insert into jobs(job_id,idempotency_key,task_id,payload,status,created_at,updated_at) values(?,?,?,?,?,?,?)",
            (job_id, idempotency_key, payload["task_id"], json.dumps(payload), "queued", now, now),
        )
        return job_id, "queued"


def cache_claimed_job(queue_message: dict):
    message_id = int(queue_message.get("msg_id") or 0)
    envelope = queue_message.get("message")
    if message_id <= 0 or not isinstance(envelope, dict):
        raise RuntimeError("Invalid durable render queue envelope")
    job_id = str(envelope.get("job_id") or "").strip()
    payload = envelope.get("payload")
    created_at = int(envelope.get("job_created_at") or 0)
    if not job_id or not isinstance(payload, dict) or created_at <= 0:
        raise RuntimeError("Durable render queue message is missing job metadata")
    payload_task_id = int(payload.get("task_id") or 0)
    envelope_task_id = int(envelope.get("task_id") or 0)
    if payload_task_id <= 0 or payload_task_id != envelope_task_id or not payload.get("callback_url"):
        raise RuntimeError("Durable render queue message has an invalid render payload")

    now = int(time.time())
    idempotency_key = "pgmq:" + str(message_id)
    with sqlite3.connect(DB_PATH) as db:
        db.row_factory = sqlite3.Row
        existing = db.execute(
            "select * from jobs where job_id=? or idempotency_key=?",
            (job_id, idempotency_key),
        ).fetchone()
        if existing:
            if existing["job_id"] != job_id:
                raise RuntimeError("Durable queue message ID conflicts with a cached render job")
            if existing["status"] == "done":
                return job_id, "done"
            if existing["status"] == "failed_callback_accepted":
                return job_id, "failed_callback_accepted"
            db.execute(
                "update jobs set idempotency_key=?,payload=?,status='running',result=null,error=null,updated_at=? where job_id=?",
                (idempotency_key, json.dumps(payload), now, job_id),
            )
            return job_id, "running"
        db.execute(
            "insert into jobs(job_id,idempotency_key,task_id,payload,status,created_at,updated_at) values(?,?,?,?,?,?,?)",
            (job_id, idempotency_key, int(payload["task_id"]), json.dumps(payload), "running", created_at, now),
        )
    return job_id, "running"


def _queue_heartbeat_loop(queue_client: DurableQueueClient, message_id: int, stop_event: threading.Event):
    while not stop_event.wait(60):
        try:
            if not queue_client.heartbeat(message_id):
                logger.warning("Durable render queue lease was not extended message_id=%s", message_id)
        except Exception:
            logger.exception("Durable render queue heartbeat failed message_id=%s", message_id)


def _studio_request(method: str, path: str, **kwargs):
    response = requests.request(method, AI_STUDIO_URL + path, timeout=60, **kwargs)
    if not response.ok:
        raise RuntimeError(f"AI Video Studio API {method} {path} returned HTTP {response.status_code}: {response.text[:300]}")
    return response


def _split_tts_text(text: str, limit: int = 3600) -> list[str]:
    words = text.split()
    chunks = []
    current = ""
    for word in words:
        candidate = (current + " " + word).strip()
        if len(candidate) > limit and current:
            chunks.append(current)
            current = word
        else:
            current = candidate
    if current:
        chunks.append(current)
    return chunks


def _write_ffmpeg_concat_list(audio_paths, concat_path: str):
    """Write paths in FFmpeg concat-demuxer syntax; JSON double quotes are not valid here."""
    with open(concat_path, "w", encoding="utf-8") as listing:
        for audio_path in audio_paths:
            escaped = str(audio_path).replace("\\", "\\\\").replace("'", "\\'")
            listing.write("file '" + escaped + "'\n")


def _hf_tts_fallback_enabled() -> bool:
    return os.getenv("ENABLE_HF_TTS_FALLBACK", "").strip().lower() in {"1", "true", "yes", "on"}


def _generate_voice_studio_audio(script: str, target: str, voice_override: str | None = None):
    """Use the separate VoiceStudio local API for the final narration track."""
    base = os.getenv("VOICE_STUDIO_URL", "http://127.0.0.1:3900").rstrip("/")
    api_key = os.getenv("VOICE_STUDIO_API_KEY", "").strip()
    # VoiceStudio's API expects a Bearer header even when auth is configured empty.
    headers = {"authorization": "Bearer " + api_key}
    model = os.getenv("VOICE_STUDIO_MODEL", "").strip()
    phone_mode = os.getenv("VOICE_STUDIO_TTS_MODE", os.getenv("VOICE_STUDIO_ASR_MODE", "standard")).strip().lower() == "phone"
    if not model and not phone_mode:
        raise RuntimeError("Set VOICE_STUDIO_MODEL for a server API, or use phone mode with a model selected in the VoiceStudio Android app")
    voice = str(voice_override or os.getenv("VOICE_STUDIO_VOICE", "default")).strip()
    language = os.getenv("VOICE_STUDIO_LANGUAGE", "").strip()
    chunks = _split_tts_text(script, limit=int(os.getenv("VOICE_STUDIO_TTS_CHUNK_CHARS", "1800")))
    if not chunks:
        raise RuntimeError("VoiceStudio narration script is empty")
    with tempfile.TemporaryDirectory(prefix="autopolis-voicestudio-") as temp:
        audio_paths = []
        for index, chunk in enumerate(chunks):
            body = {"input": chunk, "voice": voice, "response_format": "wav"}
            if model:
                body["model"] = model
            if language:
                body["language"] = language
            response = None
            for attempt in range(3):
                try:
                    response = requests.post(
                        base + "/v1/audio/speech",
                        headers=headers,
                        json=body,
                        timeout=(20, 900),
                    )
                except requests.exceptions.RequestException as exc:
                    if attempt == 2:
                        raise RuntimeError(f"VoiceStudio TTS transport failed: {exc}") from exc
                    time.sleep(0.5 * (2 ** attempt))
                    continue
                if response.ok:
                    break
                if 500 <= response.status_code < 600 and attempt < 2:
                    time.sleep(0.5 * (2 ** attempt))
                    continue
                raise RuntimeError(
                    f"VoiceStudio TTS failed with HTTP {response.status_code}: {response.text[:300]}"
                )
            if not response.content or not response.headers.get("content-type", "").lower().startswith("audio/"):
                raise RuntimeError("VoiceStudio did not return an audio/* response")
            chunk_path = os.path.join(temp, f"voice-{index:04d}.wav")
            with open(chunk_path, "wb") as output:
                output.write(response.content)
            audio_paths.append(chunk_path)
        if len(audio_paths) == 1:
            shutil.copyfile(audio_paths[0], target)
        else:
            concat_path = os.path.join(temp, "audio-list.txt")
            _write_ffmpeg_concat_list(audio_paths, concat_path)
            subprocess.run([
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                "-f", "concat", "-safe", "0", "-i", concat_path,
                "-c:a", "pcm_s16le", "-ar", "24000", "-ac", "1", target,
            ], capture_output=True, text=True, timeout=1800, check=True)
    if not os.path.getsize(target):
        raise RuntimeError("VoiceStudio returned an empty narration WAV")



def _generate_kokoro_hf_audio(script: str, target: str):
    """Fallback narration via a public Kokoro Space; scripts are sent to that third party."""
    space = os.getenv("KOKORO_HF_SPACE", "Nymbo/Kokoro-TTS").strip()
    voice = os.getenv("KOKORO_HF_VOICE", "af_heart").strip()
    speed = float(os.getenv("KOKORO_HF_SPEED", "1.0"))
    client = _create_hf_client(space, os.getenv("HF_TOKEN", "").strip() or None)
    result = client.predict(script, speed, voice, api_name="/generate_speech")

    # Gradio Audio may return a path/URL, a path dictionary, or (sample_rate, waveform).
    source_path = None
    if isinstance(result, dict):
        source_path = result.get("path") or result.get("url")
    elif isinstance(result, (tuple, list)) and len(result) == 2:
        first, second = result
        if isinstance(first, (str, os.PathLike)):
            source_path = first
        elif isinstance(first, (int, float)):
            import numpy as np
            import wave
            sample_rate = int(first)
            waveform = np.asarray(second).squeeze()
            if waveform.size == 0:
                raise RuntimeError("Kokoro returned an empty waveform")
            if waveform.dtype.kind == "f":
                peak = float(np.max(np.abs(waveform)))
                if peak > 1.0:
                    waveform = waveform / peak
                waveform = np.clip(waveform, -1.0, 1.0)
                waveform = (waveform * 32767.0).astype(np.int16)
            else:
                waveform = waveform.astype(np.int16)
            raw_path = target + ".kokoro-raw.wav"
            with wave.open(raw_path, "wb") as output:
                output.setnchannels(1)
                output.setsampwidth(2)
                output.setframerate(sample_rate)
                output.writeframes(waveform.tobytes())
            source_path = raw_path
    elif isinstance(result, (str, os.PathLike)):
        source_path = result

    if not source_path:
        raise RuntimeError("Kokoro Space returned no audio file")
    source_path = str(source_path)
    raw_path = target + ".kokoro-source"
    if source_path.startswith(("https://", "http://")):
        response = requests.get(source_path, timeout=(20, 600))
        response.raise_for_status()
        with open(raw_path, "wb") as output:
            output.write(response.content)
    elif os.path.isfile(source_path):
        shutil.copyfile(source_path, raw_path)
    else:
        raise RuntimeError("Kokoro Space audio path is unavailable")
    if not os.path.getsize(raw_path):
        raise RuntimeError("Kokoro Space returned an empty audio file")
    subprocess.run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", raw_path,
        "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", target,
    ], capture_output=True, text=True, timeout=900, check=True)
    if not os.path.isfile(target) or not os.path.getsize(target):
        raise RuntimeError("Kokoro fallback produced an empty narration WAV")



def _seconds_to_srt(value: float) -> str:
    milliseconds = max(0, int(round(value * 1000)))
    hours, remainder = divmod(milliseconds, 3600000)
    minutes, remainder = divmod(remainder, 60000)
    seconds, millis = divmod(remainder, 1000)
    return f"{hours:02d}:{minutes:02d}:{seconds:02d},{millis:03d}"


def _phone_text_to_srt(text: str, start: float, duration: float, start_index: int = 1) -> str:
    import re
    sentences = [part.strip() for part in re.split(r"(?<=[.!?])\s+", text.strip()) if part.strip()]
    if not sentences:
        sentences = [text.strip()] if text.strip() else []
    if not sentences:
        return ""
    total_words = max(1, sum(len(sentence.split()) for sentence in sentences))
    cursor = start
    entries = []
    index = start_index
    for sentence in sentences:
        share = duration * len(sentence.split()) / total_words
        end = min(start + duration, cursor + share)
        entries.append(f"{index}\n{_seconds_to_srt(cursor)} --> {_seconds_to_srt(end)}\n{sentence}\n")
        index += 1
        cursor = end
    return "\n".join(entries)



def _script_to_srt(text: str, duration: float) -> str:
    """Create estimated line-level captions from narration when ASR is unavailable."""
    import re

    if not text or not math.isfinite(float(duration)) or float(duration) <= 0:
        return ""
    lines = []
    for raw in str(text).splitlines():
        line = raw.strip()
        line = re.sub(r"^\s*(?:[-*]\s+|\d+[.)]\s+)", "", line)
        line = line.replace("**", "").replace("__", "").strip()
        line = re.sub(r"^\[\d{1,2}:\d{2}(?:\s*[–—-]\s*\d{1,2}:\d{2})?\]\s*", "", line)
        if line and not line.startswith("#"):
            lines.append(line)
    if not lines:
        return ""

    total_words = max(1, sum(len(line.split()) for line in lines))
    total_duration = float(duration)
    cursor = 0.0
    entries = []
    for index, line in enumerate(lines, start=1):
        share = total_duration * len(line.split()) / total_words
        end = total_duration if index == len(lines) else min(total_duration, cursor + share)
        entries.append(
            f"{index}\n{_seconds_to_srt(cursor)} --> {_seconds_to_srt(end)}\n{line}\n"
        )
        cursor = end
    return "\n".join(entries)




def _transcribe_voice_studio_phone(audio_path: str, target: str, headers: dict) -> str | None:
    """Use VoiceStudio Android Phone Speech API, which accepts base64 PCM WAV <=30s."""
    base = os.getenv("VOICE_STUDIO_URL", "").rstrip("/")
    duration = _probe_audio_duration(audio_path)
    chunk_seconds = 25
    with tempfile.TemporaryDirectory(prefix="voicestudio-phone-asr-") as temp:
        all_srt = []
        next_caption_index = 1
        for index, offset in enumerate(range(0, int(duration) + 1, chunk_seconds)):
            chunk_path = os.path.join(temp, f"asr-{index:03d}.wav")
            subprocess.run([
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                "-ss", str(offset), "-i", audio_path, "-t", str(chunk_seconds),
                "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", chunk_path,
            ], capture_output=True, text=True, timeout=180, check=True)
            if not os.path.isfile(chunk_path) or not os.path.getsize(chunk_path):
                break
            with open(chunk_path, "rb") as audio:
                encoded = base64.b64encode(audio.read()).decode("ascii")
            response = requests.post(
                base + "/v1/audio/transcriptions",
                headers=headers,
                json={"audio": encoded},
                timeout=(20, 600),
            )
            if not response.ok:
                raise RuntimeError(f"VoiceStudio phone ASR failed with HTTP {response.status_code}: {response.text[:300]}")
            try:
                data = response.json()
                text = data.get("text") or data.get("transcription") or ""
            except ValueError:
                text = response.text
            text = str(text).strip()
            if text:
                chunk_duration = min(chunk_seconds, max(0.1, duration - offset))
                caption_block = _phone_text_to_srt(text, float(offset), chunk_duration, next_caption_index)
                all_srt.append(caption_block)
                next_caption_index += len(caption_block.split("\n\n"))
    captions = "\n".join(part for part in all_srt if part).strip()
    if not captions:
        return None
    with open(target, "w", encoding="utf-8") as output:
        output.write(captions + "\n")
    return target


def _transcribe_voice_studio_audio(audio_path: str, target: str) -> str | None:
    """Transcribe captions with VoiceStudio server or its Android phone speech API."""
    base = os.getenv("VOICE_STUDIO_URL", "http://127.0.0.1:3900").rstrip("/")
    headers = {}
    api_key = os.getenv("VOICE_STUDIO_API_KEY", "").strip()
    if api_key:
        headers["authorization"] = "Bearer " + api_key
    if os.getenv("VOICE_STUDIO_ASR_MODE", "standard").strip().lower() == "phone":
        return _transcribe_voice_studio_phone(audio_path, target, headers)
    form_data = {"model": os.getenv("VOICE_STUDIO_ASR_MODEL", "whisper-1"), "response_format": "srt"}
    language = os.getenv("VOICE_STUDIO_LANGUAGE", "").strip()
    if language:
        form_data["language"] = language
    with open(audio_path, "rb") as audio:
        response = requests.post(
            base + "/v1/audio/transcriptions",
            headers=headers,
            data=form_data,
            files={"file": ("narration.wav", audio, "audio/wav")},
            timeout=(20, 1800),
        )
    if not response.ok:
        raise RuntimeError(f"VoiceStudio ASR failed with HTTP {response.status_code}: {response.text[:300]}")
    captions = response.text.strip()
    if not captions:
        return None
    with open(target, "w", encoding="utf-8") as output:
        output.write(captions + "\\n")
    return target


def _probe_audio_duration(path: str) -> float:
    proc = subprocess.run([
        "ffprobe", "-v", "error", "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1", path,
    ], capture_output=True, text=True, timeout=60, check=True)
    duration = float(proc.stdout.strip() or 0)
    if duration <= 0:
        raise RuntimeError("VoiceStudio narration has no valid duration")
    return duration


def _sha256_file(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _probe(path: str, require_audio: bool = True) -> dict:
    """Probe a video artifact; intermediate visual sources may legitimately be silent."""
    proc = subprocess.run(
        ["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", path],
        capture_output=True, text=True, timeout=60, check=True,
    )
    data = json.loads(proc.stdout)
    streams = data.get("streams", [])
    duration = float(data.get("format", {}).get("duration") or 0)
    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
    if not video or (require_audio and not audio) or duration <= 0:
        raise RuntimeError("QC failed: MP4 must contain playable video and audio streams and positive duration")
    width = int(video.get("width") or 0)
    height = int(video.get("height") or 0)
    if width <= 0 or height <= 0:
        raise RuntimeError(f"QC failed: video dimensions must be positive; got {width}x{height}")
    return {
        "duration_seconds": round(duration, 2),
        "width": width,
        "height": height,
        "video_codec": video.get("codec_name"),
        "audio_codec": audio.get("codec_name") if audio else None,
    }

def _download_studio_video(project_id: str, target: str):
    url = f"{AI_STUDIO_URL}/projects/{quote(project_id, safe='')}/download"
    with requests.get(url, stream=True, timeout=(20, 1800)) as response:
        if not response.ok:
            raise RuntimeError(f"AI Video Studio download failed with HTTP {response.status_code}")
        total = 0
        with open(target, "wb") as output:
            for chunk in response.iter_content(chunk_size=1024 * 1024):
                if not chunk:
                    continue
                total += len(chunk)
                if total > MAX_SOURCE_BYTES:
                    raise RuntimeError("AI Video Studio output exceeded 1 GB source limit")
                output.write(chunk)
    if not os.path.getsize(target):
        raise RuntimeError("AI Video Studio returned an empty MP4")


def _resolution_dimensions(resolution: str, deliverable_type: str) -> tuple[int, int] | None:
    """Return minimum output dimensions; 'source' preserves provider dimensions."""
    if resolution == "source":
        return None
    landscape = {
        "720p": (1280, 720),
        "1080p": (1920, 1080),
        "1440p": (2560, 1440),
    }
    if resolution not in landscape:
        raise ValueError(f"Unsupported resolution profile: {resolution}")
    width, height = landscape[resolution]
    if deliverable_type == "reel":
        return height, width
    return width, height


def _validate_resolution_qc(qc: dict, resolution: str, deliverable_type: str) -> None:
    target = _resolution_dimensions(resolution, deliverable_type)
    if target is None:
        return
    width = int(qc.get("width") or 0)
    height = int(qc.get("height") or 0)
    target_width, target_height = target
    if width < target_width or height < target_height:
        raise RuntimeError(
            "QC failed: requested resolution profile "
            f"{resolution} requires at least {target_width}x{target_height}; got {width}x{height}"
        )
    expected_ratio = target_width / target_height
    actual_ratio = width / height if height else 0.0
    ratio_error = abs(actual_ratio - expected_ratio) / expected_ratio if expected_ratio else 1.0
    max_ratio_error = float(os.getenv("VIDEO_QC_MAX_ASPECT_RATIO_ERROR", "0.02"))
    if max_ratio_error < 0:
        raise RuntimeError("VIDEO_QC_MAX_ASPECT_RATIO_ERROR must be non-negative")
    if ratio_error > max_ratio_error:
        raise RuntimeError(
            "QC failed: requested resolution profile "
            f"{resolution} aspect ratio must be {expected_ratio:.4f}; got {actual_ratio:.4f} "
            f"(relative error {ratio_error:.2%}, allowed {max_ratio_error:.2%})"
        )


def _select_render_source(configured_provider: str, resolution: str,
                          ltx_enabled: bool | None = None) -> str:
    if ltx_enabled is None:
        ltx_enabled = os.getenv("LTX_ZEROGPU_ENABLED", "false").strip().lower() in {"1", "true", "yes"}
    agnes_enabled = os.getenv("AGNES_VIDEO_ENABLED", "false").strip().lower() in {"1", "true", "yes"}
    try:
        return resolve_render_provider(
            configured_provider,
            resolution,
            ltx_enabled=ltx_enabled,
            agnes_enabled=agnes_enabled,
            agnes_api_key_present=bool(os.getenv("AGNES_API_KEY", "").strip()),
        )
    except ValueError as exc:
        raise RuntimeError(str(exc)) from exc

def _studio_render_options(resolution: str) -> dict:
    """Request provider-side model upscaling for a named output profile."""
    return {
        "subtitles": False,
        "music": False,
        "interpolation": True,
        "upscaling": resolution != "source",
        "consistency": "schnell",
    }


def _validate_narration_coverage(video_duration: float, voice_duration: float) -> None:
    """Fail closed when narration is missing or ends materially before the video."""
    if video_duration <= 0:
        raise RuntimeError("QC failed: video duration must be positive")
    if voice_duration <= 0:
        raise RuntimeError("QC failed: narration duration must be positive")
    tolerance = float(os.getenv("VIDEO_QC_MAX_UNNARRATED_SECONDS", "3.0"))
    if tolerance < 0:
        raise RuntimeError("VIDEO_QC_MAX_UNNARRATED_SECONDS must be non-negative")
    unvoiced_seconds = max(0.0, video_duration - voice_duration)
    if unvoiced_seconds > tolerance:
        raise RuntimeError(
            "QC failed: narration coverage is too short; "
            f"video={video_duration:.2f}s voice={voice_duration:.2f}s "
            f"uncovered={unvoiced_seconds:.2f}s allowed={tolerance:.2f}s"
        )


def _validate_visual_coverage(video_duration: float, voice_duration: float) -> None:
    """High-resolution AI footage must not be padded with a long frozen final frame."""
    tolerance = float(os.getenv("VIDEO_QC_MAX_UNVISUALIZED_SECONDS", "3.0"))
    if tolerance < 0:
        raise RuntimeError("VIDEO_QC_MAX_UNVISUALIZED_SECONDS must be non-negative")
    unvisualized_seconds = max(0.0, voice_duration - video_duration)
    if unvisualized_seconds > tolerance:
        raise RuntimeError(
            "QC failed: visual coverage is too short; "
            f"video={video_duration:.2f}s voice={voice_duration:.2f}s "
            f"unvisualized={unvisualized_seconds:.2f}s allowed={tolerance:.2f}s"
        )


def _compress_video(source: str, voice_audio: str, target: str, video_duration: float, voice_duration: float, subtitle_path: str | None = None):
    _validate_narration_coverage(video_duration, voice_duration)
    duration = max(video_duration, voice_duration)
    target_video_bps = int((MAX_VIDEO_BYTES * 0.82 * 8 / max(duration, 1)) - 160000)
    target_video_bps = max(250000, min(target_video_bps, 6000000))
    pad_video = max(0.0, voice_duration - video_duration)
    filters = []
    if pad_video > 0.05:
        filters.append(f"tpad=stop_mode=clone:stop_duration={pad_video:.3f}")
    if subtitle_path:
        filters.append("subtitles=" + subtitle_path)
    video_filter = ["-vf", ",".join(filters)] if filters else []
    subprocess.run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-filter_threads", "1", "-filter_complex_threads", "1", "-i", source, "-i", voice_audio,
        "-map", "0:v:0", "-map", "1:a:0", *video_filter, "-af", "apad", "-shortest",
        "-c:v", "libx264", "-threads:v", "1", "-preset", "ultrafast", "-b:v", str(target_video_bps),
        "-maxrate", str(target_video_bps), "-bufsize", str(target_video_bps * 2),
        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
        "-movflags", "+faststart", target,
    ], capture_output=True, text=True, timeout=7200, check=True)
    size = os.path.getsize(target)
    if size <= 0 or size > MAX_VIDEO_BYTES:
        raise RuntimeError(f"Compressed MP4 must be under 100 MB; got {size} bytes")


def _upload_to_autopolis_storage(path: str, task_id: int, job_id: str) -> str:
    base = os.getenv("AUTOPOLIS_PUBLIC_URL", "").rstrip("/")
    token = os.getenv("VIDEO_RENDERER_TOKEN", "").strip()
    if not base or not token:
        raise RuntimeError("AUTOPOLIS_PUBLIC_URL and VIDEO_RENDERER_TOKEN are required for secure media upload")
    endpoint = base + "/api/video-render-storage"
    headers = {"authorization": "Bearer " + token, "content-type": "application/json"}
    common = {"task_id": task_id, "job_id": job_id}
    upload_url_response = requests.post(
        endpoint, headers=headers, json={**common, "action": "upload_url"}, timeout=60,
    )
    if not upload_url_response.ok:
        raise RuntimeError(f"Autopolis signed upload URL failed with HTTP {upload_url_response.status_code}: {upload_url_response.text[:300]}")
    signed_url = upload_url_response.json().get("signed_url")
    if not signed_url or not str(signed_url).startswith("https://"):
        raise RuntimeError("Autopolis returned an invalid signed upload URL")
    with open(path, "rb") as media:
        upload = requests.put(
            signed_url, data=media,
            headers={"content-type": "video/mp4", "x-upsert": "true"},
            timeout=(30, 900),
        )
    if not upload.ok:
        raise RuntimeError(f"Supabase signed media upload failed with HTTP {upload.status_code}: {upload.text[:300]}")
    download_url_response = requests.post(
        endpoint, headers=headers, json={**common, "action": "download_url"}, timeout=60,
    )
    if not download_url_response.ok:
        raise RuntimeError(f"Autopolis signed download URL failed with HTTP {download_url_response.status_code}: {download_url_response.text[:300]}")
    video_url = download_url_response.json().get("video_url")
    if not video_url or not str(video_url).startswith("https://"):
        raise RuntimeError("Autopolis returned an invalid signed download URL")
    return video_url


def _upload_audio_preview_to_autopolis_storage(path: str, task_id: int, job_id: str) -> str:
    base = os.getenv("AUTOPOLIS_PUBLIC_URL", "").rstrip("/")
    token = os.getenv("VIDEO_RENDERER_TOKEN", "").strip()
    if not base or not token:
        raise RuntimeError("AUTOPOLIS_PUBLIC_URL and VIDEO_RENDERER_TOKEN are required for audio preview upload")
    endpoint = base + "/api/video-render-storage"
    headers = {"authorization": "Bearer " + token, "content-type": "application/json"}
    common = {"task_id": task_id, "job_id": job_id}
    upload_response = requests.post(
        endpoint, headers=headers, json={**common, "action": "audio_upload_url"}, timeout=60,
    )
    if not upload_response.ok:
        raise RuntimeError(f"Autopolis audio signed upload URL failed with HTTP {upload_response.status_code}: {upload_response.text[:300]}")
    signed_url = upload_response.json().get("signed_url")
    if not signed_url or not str(signed_url).startswith("https://"):
        raise RuntimeError("Autopolis returned an invalid signed audio upload URL")
    with open(path, "rb") as audio:
        upload = requests.put(
            signed_url, data=audio,
            headers={"content-type": "audio/wav", "x-upsert": "true"},
            timeout=(30, 300),
        )
    if not upload.ok:
        raise RuntimeError(f"Supabase signed audio upload failed with HTTP {upload.status_code}: {upload.text[:300]}")
    download_response = requests.post(
        endpoint, headers=headers, json={**common, "action": "audio_download_url"}, timeout=60,
    )
    if not download_response.ok:
        raise RuntimeError(f"Autopolis signed audio download URL failed with HTTP {download_response.status_code}: {download_response.text[:300]}")
    audio_url = download_response.json().get("audio_url")
    if not audio_url or not str(audio_url).startswith("https://"):
        raise RuntimeError("Autopolis returned an invalid signed audio download URL")
    return audio_url


def _scene_prompts(script: str, limit: int = 42) -> list[str]:
    paragraphs = [part.strip() for part in script.splitlines() if part.strip()]
    words = []
    for paragraph in paragraphs:
        words.extend(paragraph.split())
    if not words:
        return []
    chunks = []
    current = []
    for word in words:
        current.append(word)
        if len(current) >= limit:
            chunks.append(" ".join(current))
            current = []
    if current:
        chunks.append(" ".join(current))
    return chunks


_AGNES_LAST_SUBMIT = 0.0


def _agnes_generate_clip(prompt: str, target: str, deliverable_type: str) -> str:
    """Generate and download one explicit 720P clip from Agnes Video 2.5 Flash."""
    api_key = os.getenv("AGNES_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("AGNES_API_KEY is required for Agnes Video Flash")
    if os.getenv("AGNES_VIDEO_ENABLED", "false").strip().lower() not in {"1", "true", "yes"}:
        raise RuntimeError("AGNES_VIDEO_ENABLED must be true to opt in to hosted Agnes video processing")
    base = os.getenv("AGNES_BASE_URL", "https://apihub.agnes-ai.com/v1").rstrip("/")
    if not base.endswith("/v1"):
        base += "/v1"
    model = "agnes-video-2.5-flash"
    seconds = str(int(os.getenv("AGNES_VIDEO_SECONDS", "12")))
    if seconds not in {str(value) for value in range(4, 13)}:
        raise RuntimeError("AGNES_VIDEO_SECONDS must be between 4 and 12")
    ratio = "9:16" if deliverable_type == "reel" else "16:9"
    interval = max(0, int(os.getenv("AGNES_VIDEO_MIN_INTERVAL_SECONDS", "60")))
    global _AGNES_LAST_SUBMIT
    wait = interval - (time.monotonic() - _AGNES_LAST_SUBMIT)
    if _AGNES_LAST_SUBMIT and wait > 0:
        time.sleep(wait)
    headers = {"authorization": "Bearer " + api_key, "content-type": "application/json"}
    response = requests.post(base + "/videos", headers=headers, json={
        "model": model, "prompt": prompt, "mode": "text", "seconds": seconds,
        "size": "720P", "aspect_ratio": ratio, "n": 1,
    }, timeout=(20, 180))
    _AGNES_LAST_SUBMIT = time.monotonic()
    if not response.ok:
        raise RuntimeError(f"Agnes Video create failed with HTTP {response.status_code}: {response.text[:300]}")
    try:
        created = response.json()
    except ValueError as exc:
        raise RuntimeError("Agnes Video create returned invalid JSON") from exc
    video_id = str(created.get("video_id") or "").strip()
    if not video_id:
        raise RuntimeError("Agnes Video create response did not include video_id")
    result_url = os.getenv("AGNES_VIDEO_RESULT_URL", "").strip()
    if not result_url:
        result_url = base[:-3] + "/agnesapi"
    deadline = time.time() + int(os.getenv("AGNES_VIDEO_TIMEOUT_SECONDS", "1800"))
    while time.time() < deadline:
        poll = requests.get(result_url, headers=headers, params={
            "video_id": video_id, "model_name": model,
        }, timeout=(20, 120))
        if not poll.ok:
            raise RuntimeError(f"Agnes Video poll failed with HTTP {poll.status_code}: {poll.text[:300]}")
        try:
            state = poll.json()
        except ValueError as exc:
            raise RuntimeError("Agnes Video poll returned invalid JSON") from exc
        status = str(state.get("status") or "").strip().lower()
        if status in {"completed", "success", "succeeded", "done"}:
            media_url = str(state.get("url") or state.get("video_url") or "").strip()
            break
        if status in {"failed", "error", "cancelled"}:
            raise RuntimeError("Agnes Video generation failed: " + str(state.get("error") or state.get("message") or status)[:300])
        time.sleep(max(1, int(os.getenv("AGNES_VIDEO_POLL_INTERVAL_SECONDS", "10"))))
    else:
        raise RuntimeError("Agnes Video generation exceeded configured timeout")
    if not media_url.startswith("https://"):
        raise RuntimeError("Agnes Video completed without a valid HTTPS MP4 URL")
    with requests.get(media_url, stream=True, timeout=(20, 600)) as download:
        if not download.ok:
            raise RuntimeError(f"Agnes Video download failed with HTTP {download.status_code}")
        total = 0
        with open(target, "wb") as output:
            for chunk in download.iter_content(chunk_size=1024 * 1024):
                if not chunk:
                    continue
                total += len(chunk)
                if total > MAX_SOURCE_BYTES:
                    raise RuntimeError("Agnes Video clip exceeded 1 GB source limit")
                output.write(chunk)
    if not os.path.isfile(target) or not os.path.getsize(target):
        raise RuntimeError("Agnes Video returned an empty clip")
    return target


def _render_with_agnes_video(script: str, title: str, deliverable_type: str, temp: str) -> str:
    """Generate 720P scene clips; provider rate limits are respected and long scripts fail closed."""
    prompts = _scene_prompts(script, limit=int(os.getenv("AGNES_VIDEO_SCENE_WORDS", "30")))
    if not prompts:
        raise RuntimeError("No script scenes available for Agnes Video")
    max_scenes = int(os.getenv("AGNES_VIDEO_MAX_SCENES", "6" if deliverable_type == "reel" else "12"))
    if len(prompts) > max_scenes:
        raise RuntimeError(
            f"Agnes Video script needs {len(prompts)} scenes but configured maximum is {max_scenes}; "
            "shorten the script or raise AGNES_VIDEO_MAX_SCENES after quota review"
        )
    target_width, target_height = (720, 1280) if deliverable_type == "reel" else (1280, 720)
    normalized = []
    for index, scene in enumerate(prompts):
        prompt = (
            f"Visual scene for the video titled {title}. {scene}. "
            "Cinematic natural motion, consistent subject, deliberate camera movement, "
            "clean frame, no text, subtitles, or logos."
        )
        clip_path = os.path.join(temp, f"agnes-clip-{index:03d}.mp4")
        _agnes_generate_clip(prompt, clip_path, deliverable_type)
        clip_qc = _probe(clip_path)
        if clip_qc["width"] < target_width or clip_qc["height"] < target_height:
            raise RuntimeError(
                f"Agnes Video Flash returned {clip_qc['width']}x{clip_qc['height']}; "
                f"720P profile requires at least {target_width}x{target_height}"
            )
        normalized_path = os.path.join(temp, f"agnes-normalized-{index:03d}.mp4")
        subprocess.run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", clip_path,
            "-vf", f"scale={target_width}:{target_height}:force_original_aspect_ratio=increase,crop={target_width}:{target_height},setsar=1,fps=24",
            "-an", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
            "-movflags", "+faststart", normalized_path,
        ], capture_output=True, text=True, timeout=900, check=True)
        normalized.append(normalized_path)
    concat_path = os.path.join(temp, "agnes-clips.txt")
    with open(concat_path, "w", encoding="utf-8") as listing:
        for path in normalized:
            listing.write("file '" + path + "'\n")
    source = os.path.join(temp, "agnes-visuals.mp4")
    subprocess.run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-f", "concat", "-safe", "0", "-i", concat_path,
        "-c", "copy", source,
    ], capture_output=True, text=True, timeout=1800, check=True)
    return source


def _create_hf_client(space: str, token: str | None):
    """Create a Gradio client using the supported HF token parameter."""
    kwargs = {"verbose": False}
    if token:
        kwargs["hf_token"] = token
    return Client(space, **kwargs)


def _download_reference_frames(reference_url: str, temp: str, frame_count: int) -> list[str]:
    """Download a direct public HTTPS video and sample frames as image-to-video references."""
    parsed = urlparse(reference_url)
    if parsed.scheme != "https" or parsed.username or parsed.password or not parsed.hostname:
        raise RuntimeError("Reference media must be a public, credential-free HTTPS URL")
    try:
        addresses = {item[4][0] for item in socket.getaddrinfo(parsed.hostname, 443, type=socket.SOCK_STREAM)}
    except socket.gaierror as exc:
        raise RuntimeError("Could not resolve the reference media host") from exc
    if not addresses or any(not ipaddress.ip_address(address).is_global for address in addresses):
        raise RuntimeError("Reference media host resolves to a non-public IP address")

    source = os.path.join(temp, "reference-source.mp4")
    total = 0
    response = requests.get(reference_url, stream=True, timeout=(20, 600), allow_redirects=False)
    try:
        if 300 <= response.status_code < 400:
            raise RuntimeError("Reference media redirects are blocked; provide a direct HTTPS video URL")
        if not response.ok:
            raise RuntimeError(f"Reference media download failed with HTTP {response.status_code}")
        content_type = str(response.headers.get("content-type", "")).split(";", 1)[0].lower()
        if not content_type.startswith("video/") and content_type != "application/octet-stream":
            raise RuntimeError("Reference URL must return a direct video/* or application/octet-stream file")
        with open(source, "wb") as output:
            for chunk in response.iter_content(chunk_size=1024 * 1024):
                if not chunk:
                    continue
                total += len(chunk)
                if total > 250 * 1024 * 1024:
                    raise RuntimeError("Reference video exceeds the 250 MB analysis limit")
                output.write(chunk)
    finally:
        response.close()
    if total <= 0:
        raise RuntimeError("Reference video is empty")

    metadata = _probe(source, require_audio=False)
    duration = float(metadata.get("duration_seconds") or 0)
    if duration <= 0:
        raise RuntimeError("Reference video duration must be positive")
    count = max(1, min(8, int(frame_count)))
    frames = []
    for index in range(count):
        timestamp = min(max(0.0, duration * (index + 0.5) / count), max(0.0, duration - 0.05))
        target = os.path.join(temp, f"reference-frame-{index:02d}.png")
        subprocess.run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
            "-ss", f"{timestamp:.3f}", "-i", source, "-frames:v", "1",
            "-vf", "scale=768:-2", target,
        ], capture_output=True, text=True, timeout=120, check=True)
        if not os.path.isfile(target) or not os.path.getsize(target):
            raise RuntimeError(f"Could not extract reference frame {index + 1}")
        frames.append(target)
    return frames


def _render_with_hf_zerogpu(script: str, title: str, deliverable_type: str, temp: str, reference_frames: list[str] | None = None) -> str:
    """Generate short visual clips through a public Hugging Face ZeroGPU Gradio Space."""
    space = os.getenv("HF_ZEROGPU_SPACE", "alexcheng0072/wan27-free-video-generator").strip()
    token = os.getenv("HF_TOKEN", "").strip() or None
    client = _create_hf_client(space, token)
    prompts = _scene_prompts(script, limit=int(os.getenv("HF_ZEROGPU_SCENE_WORDS", "42")))
    if not prompts:
        raise RuntimeError("No script scenes available for ZeroGPU video generation")
    max_scenes = int(os.getenv("HF_ZEROGPU_MAX_SCENES", "6" if deliverable_type == "reel" else "12"))
    prompts = prompts[:max_scenes]
    ratio = "480x832" if deliverable_type == "reel" else "832x480"
    duration = int(os.getenv("HF_ZEROGPU_CLIP_SECONDS", "3"))
    if duration not in (2, 3, 4, 5):
        raise RuntimeError("HF_ZEROGPU_CLIP_SECONDS must be 2, 3, 4, or 5")
    clip_paths = []
    for index, scene in enumerate(prompts):
        visual_prompt = (
            f"Cinematic visual for the video titled {title}. "
            f"Show this scene: {scene}. Natural motion, coherent subject, "
            "professional camera movement, no text, no subtitles, no logos."
        )
        logger.info("ZeroGPU scene request started scene=%d/%d duration=%s ratio=%s",
                    index + 1, len(prompts), duration, ratio)
        reference_image = reference_frames[index % len(reference_frames)] if reference_frames else None
        job = client.submit(reference_image, visual_prompt, ratio, duration, api_name="/generate_video")
        result = job.result(timeout=int(os.getenv("HF_ZEROGPU_TIMEOUT_SECONDS", "900")))
        logger.info("ZeroGPU scene request completed scene=%d/%d", index + 1, len(prompts))
        remote_path = result[0] if isinstance(result, (tuple, list)) else result
        if not remote_path:
            raise RuntimeError(f"ZeroGPU returned no video for scene {index + 1}")
        clip_path = os.path.join(temp, f"zerogpu-clip-{index:03d}.mp4")
        if str(remote_path).startswith(("https://", "http://")):
            response = requests.get(str(remote_path), timeout=(20, 600))
            response.raise_for_status()
            with open(clip_path, "wb") as output:
                output.write(response.content)
        else:
            if not os.path.isfile(str(remote_path)):
                raise RuntimeError(f"ZeroGPU output file is unavailable for scene {index + 1}")
            shutil.copyfile(str(remote_path), clip_path)
        if not os.path.getsize(clip_path):
            raise RuntimeError(f"ZeroGPU returned an empty clip for scene {index + 1}")
        clip_paths.append(clip_path)
    normalized = []
    for index, clip_path in enumerate(clip_paths):
        normalized_path = os.path.join(temp, f"normalized-clip-{index:03d}.mp4")
        width, height = (480, 832) if deliverable_type == "reel" else (832, 480)
        subprocess.run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", clip_path,
            "-vf", f"scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24",
            "-an", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
            "-movflags", "+faststart", normalized_path,
        ], capture_output=True, text=True, timeout=900, check=True)
        normalized.append(normalized_path)
    concat_path = os.path.join(temp, "zerogpu-clips.txt")
    with open(concat_path, "w", encoding="utf-8") as listing:
        for path in normalized:
            listing.write("file " + json.dumps(path) + "\n")
    source = os.path.join(temp, "zerogpu-visuals.mp4")
    subprocess.run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-f", "concat", "-safe", "0", "-i", concat_path,
        "-c", "copy", source,
    ], capture_output=True, text=True, timeout=1800, check=True)
    return source


def _ltx_request_dimensions(target: tuple[int, int], multiple: int = 32) -> tuple[int, int]:
    """Round target width/height up to LTX's spatial multiple without downscaling."""
    if multiple <= 0:
        raise ValueError("multiple must be positive")
    width, height = target
    return ((width + multiple - 1) // multiple * multiple,
            (height + multiple - 1) // multiple * multiple)


def _render_with_ltx_zerogpu(script: str, title: str, deliverable_type: str,
                               resolution: str, temp: str) -> str:
    """Generate target-resolution scene clips with the public Lightricks LTX-2.3 Space."""
    space = os.getenv("LTX_ZEROGPU_SPACE", "Lightricks/LTX-2-3").strip()
    token = os.getenv("HF_TOKEN", "").strip() or None
    prompts = _scene_prompts(script, limit=int(os.getenv("LTX_ZEROGPU_SCENE_WORDS", "24")))
    if not prompts:
        raise RuntimeError("No script scenes available for LTX ZeroGPU generation")
    default_max_scenes = "4" if deliverable_type == "reel" else "6"
    max_scenes = int(os.getenv("LTX_ZEROGPU_MAX_SCENES", default_max_scenes))
    if max_scenes < 1:
        raise RuntimeError("LTX_ZEROGPU_MAX_SCENES must be positive")
    prompts = prompts[:max_scenes]
    target = _resolution_dimensions(resolution, deliverable_type)
    if target is None:
        target = (1024, 1536) if deliverable_type == "reel" else (1536, 1024)
    target_width, target_height = target
    # The public Lightricks ZeroGPU Space documents high-tier presets up to
    # 1536x1024 landscape / 1024x1536 portrait. Custom larger dimensions may
    # be accepted by its UI, but are not verified for stable generation or
    # ZeroGPU runtime. Fail closed until real artifacts prove them.
    max_width, max_height = (1536, 1024) if deliverable_type != "reel" else (1024, 1536)
    if target_width > max_width or target_height > max_height:
        raise RuntimeError(
            "LTX ZeroGPU public Space has no verified preset for requested "
            f"profile {resolution} ({target_width}x{target_height}); verified "
            "high-tier presets are 1536x1024 landscape / 1024x1536 portrait. "
            "Use a provider with verified native target-resolution output."
        )
    # Request the Space's documented high-resolution preset, then crop to the
    # deliverable profile below. Custom 720p dimensions are not a documented
    # preset and have not been artifact-verified.
    request_width, request_height = (1024, 1536) if deliverable_type == "reel" else (1536, 1024)
    # Initialize the remote client only after local profile validation, so
    # rejected dimensions do not even contact the public Space.
    client = _create_hf_client(space, token)
    max_clip_seconds = float(os.getenv("LTX_ZEROGPU_MAX_CLIP_SECONDS", "10"))
    if not 1 <= max_clip_seconds <= 10:
        raise RuntimeError("LTX_ZEROGPU_MAX_CLIP_SECONDS must be between 1 and 10 seconds")

    clip_paths = []
    for index, scene in enumerate(prompts):
        scene_duration = max(2.0, min(max_clip_seconds, round(len(scene.split()) / 2.5, 1)))
        visual_prompt = (
            f"Cinematic scene for {title}. Visualize: {scene}. "
            "Natural motion, coherent subject, deliberate camera movement, "
            "consistent lighting and art direction, no text, no subtitles, no logos."
        )
        result = client.predict(
            None, visual_prompt, scene_duration, False,
            int(uuid.uuid4().int % (2**31 - 1)), True,
            request_height, request_width,
            api_name="/generate_video",
        )
        remote_path = result[0] if isinstance(result, (tuple, list)) else result
        if isinstance(remote_path, dict):
            remote_path = remote_path.get("path") or remote_path.get("url")
        if not remote_path:
            raise RuntimeError(f"LTX ZeroGPU returned no video for scene {index + 1}")
        clip_path = os.path.join(temp, f"ltx-clip-{index:03d}.mp4")
        if str(remote_path).startswith(("https://", "http://")):
            response = requests.get(str(remote_path), timeout=(20, 900))
            response.raise_for_status()
            with open(clip_path, "wb") as output:
                output.write(response.content)
        elif os.path.isfile(str(remote_path)):
            shutil.copyfile(str(remote_path), clip_path)
        else:
            raise RuntimeError(f"LTX output file is unavailable for scene {index + 1}")
        clip_qc = _probe(clip_path)
        if clip_qc["width"] < target_width or clip_qc["height"] < target_height:
            raise RuntimeError(
                "LTX output did not meet requested resolution: "
                f"wanted at least {target_width}x{target_height}, "
                f"got {clip_qc['width']}x{clip_qc['height']}"
            )
        normalized_path = os.path.join(temp, f"ltx-normalized-{index:03d}.mp4")
        subprocess.run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", clip_path,
            "-vf", f"crop={target_width}:{target_height}:(iw-ow)/2:(ih-oh)/2,setsar=1,fps=24",
            "-an", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
            "-movflags", "+faststart", normalized_path,
        ], capture_output=True, text=True, timeout=1800, check=True)
        clip_paths.append(normalized_path)

    concat_path = os.path.join(temp, "ltx-clips.txt")
    with open(concat_path, "w", encoding="utf-8") as listing:
        for path in clip_paths:
            listing.write("file " + json.dumps(path) + "\n")
    source = os.path.join(temp, "ltx-visuals.mp4")
    subprocess.run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-f", "concat", "-safe", "0", "-i", concat_path,
        "-c", "copy", source,
    ], capture_output=True, text=True, timeout=1800, check=True)
    return source



def _motion_graphics_wrap(text: str, width: int, max_lines: int = 6) -> str:
    clean = " ".join(str(text or "").replace("**", "").replace("__", "").split())
    lines = textwrap.wrap(clean, width=max(12, width), break_long_words=True, break_on_hyphens=False)
    if len(lines) > max_lines:
        lines = lines[:max_lines]
        lines[-1] = lines[-1].rstrip(" .") + "…"
    return "\n".join(lines)


def _render_with_motion_graphics(script: str, title: str, deliverable_type: str,
                                 resolution: str, temp: str) -> str:
    """Render a fully local, animated motion-graphics video with FFmpeg; no cloud GPU."""
    normalized_script = re.sub(r"\*\*|__|\[[0-9:–— -]+\]", "", str(script or ""))
    prompts = _scene_prompts(normalized_script, limit=int(os.getenv("MOTION_GRAPHICS_SCENE_WORDS", "30")))
    if not prompts:
        raise RuntimeError("No script scenes available for local motion graphics")
    max_scenes = int(os.getenv("MOTION_GRAPHICS_MAX_SCENES", "6"))
    if max_scenes < 1:
        raise RuntimeError("MOTION_GRAPHICS_MAX_SCENES must be positive")
    prompts = prompts[:max_scenes]

    word_count = len(normalized_script.split())
    if word_count > 160:
        raise RuntimeError(
            f"Motion-graphics script is {word_count} words; shorten it to 160 words or less "
            "so the final Short stays within 60 seconds."
        )
    target_duration = 45.0
    scene_duration = target_duration / len(prompts)

    target = _resolution_dimensions(resolution, deliverable_type)
    if target is None:
        width, height = (720, 1280) if deliverable_type == "reel" else (1280, 720)
    else:
        width, height = target
    width = max(320, int(width))
    height = max(320, int(height))

    font = os.getenv(
        "MOTION_GRAPHICS_FONT",
        "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
    ).strip()
    if not os.path.isfile(font):
        fallback_font = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
        if os.path.isfile(fallback_font):
            font = fallback_font
        else:
            raise RuntimeError("Motion graphics font missing; install fonts-noto-core in the worker image")

    backgrounds = ["0x07111f", "0x10102b", "0x111827", "0x0a1628", "0x160d2b", "0x091a1a"]
    accents = ["0x00e5ff", "0xff4fd8", "0x9bff6e", "0xffc857", "0x7c9cff", "0x50fa7b"]
    clip_paths = []
    safe_title = " ".join(str(title or "Autopolis").replace("**", "").split())[:90]

    for index, scene in enumerate(prompts):
        duration = round(scene_duration, 3)
        background = backgrounds[index % len(backgrounds)]
        accent = accents[index % len(accents)]
        title_path = os.path.join(temp, f"motion-title-{index:03d}.txt")
        scene_path = os.path.join(temp, f"motion-scene-{index:03d}.txt")
        footer_path = os.path.join(temp, f"motion-footer-{index:03d}.txt")
        with open(title_path, "w", encoding="utf-8") as file:
            file.write(_motion_graphics_wrap(safe_title.upper(), 26, 2))
        with open(scene_path, "w", encoding="utf-8") as file:
            file.write(_motion_graphics_wrap(scene, max(18, int(width / max(1, height) * 30)), 6))
        with open(footer_path, "w", encoding="utf-8") as file:
            file.write(f"AUTOPOLIS  /  SCENE {index + 1:02d} OF {len(prompts):02d}")

        title_size = max(28, int(height * 0.045))
        scene_size = max(24, int(height * 0.027))
        footer_size = max(18, int(height * 0.018))
        bar_width = max(3, width // 360)
        block_width = max(12, width // 80)
        filters = [
            f"drawbox=x='mod(t*{width * 0.10:.3f},iw)':y=0:w={bar_width}:h=ih:color={accent}@0.45:t=fill",
            f"drawbox=x='iw-mod(t*{width * 0.07:.3f},iw)':y='mod(t*{height * 0.06:.3f},ih)':w={block_width}:h={max(24, height // 5)}:color={accent}@0.16:t=fill",
            f"drawbox=x={int(width * 0.06)}:y={int(height * 0.10)}:w={int(width * 0.88)}:h={int(height * 0.80)}:color=0x020611@0.28:t=fill",
            f"drawbox=x={int(width * 0.06)}:y={int(height * 0.10)}:w={int(width * 0.88)}:h={int(height * 0.80)}:color={accent}@0.65:t={max(2, width // 540)}",
            f"drawtext=fontfile={font}:textfile={title_path}:expansion=none:fontcolor=white:fontsize={title_size}:x=(w-text_w)/2:y={int(height * 0.16)}:shadowcolor=black@0.65:shadowx=3:shadowy=3",
            f"drawtext=fontfile={font}:textfile={scene_path}:expansion=none:fontcolor=white:fontsize={scene_size}:line_spacing={max(4, int(height * 0.012))}:x={int(width * 0.10)}:y={int(height * 0.40)}:box=1:boxcolor=black@0.28:boxborderw={int(width * 0.035)}",
            f"drawtext=fontfile={font}:textfile={footer_path}:expansion=none:fontcolor={accent}:fontsize={footer_size}:x={int(width * 0.08)}:y={int(height * 0.84)}",
            f"drawbox=x=0:y=ih-{max(6, height // 240)}:w='iw*t/{duration:.3f}':h={max(6, height // 240)}:color={accent}@0.9:t=fill",
            "fade=t=in:st=0:d=0.35",
            f"fade=t=out:st={max(0.0, duration - 0.35):.3f}:d=0.35",
        ]
        clip_path = os.path.join(temp, f"motion-clip-{index:03d}.mp4")
        subprocess.run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", f"color=c={background}:s={width}x{height}:r=24:d={duration:.3f}",
            "-vf", ",".join(filters),
            "-t", f"{duration:.3f}",
            "-an", "-c:v", "libx264", "-preset", "ultrafast", "-threads", "1",
            "-pix_fmt", "yuv420p", "-movflags", "+faststart",
            clip_path,
        ], capture_output=True, text=True, timeout=900, check=True)
        if not os.path.isfile(clip_path) or not os.path.getsize(clip_path):
            raise RuntimeError(f"FFmpeg produced an empty motion-graphics scene {index + 1}")
        clip_paths.append(clip_path)

    concat_path = os.path.join(temp, "motion-graphics-clips.txt")
    with open(concat_path, "w", encoding="utf-8") as listing:
        for path in clip_paths:
            listing.write("file '" + path + "'\n")
    source = os.path.join(temp, "motion-graphics-visuals.mp4")
    subprocess.run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-f", "concat", "-safe", "0", "-i", concat_path,
        "-c:v", "libx264", "-preset", "ultrafast", "-threads", "1",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart",
        source,
    ], capture_output=True, text=True, timeout=1800, check=True)
    if not os.path.isfile(source) or not os.path.getsize(source):
        raise RuntimeError("FFmpeg produced an empty local motion-graphics video")
    return source



def _validate_callback_response(response, action: str) -> dict:
    if not response.ok:
        raise RuntimeError(f"Autopolis {action} failed with HTTP {response.status_code}: {response.text[:400]}")
    try:
        body = response.json()
    except Exception as exc:
        raise RuntimeError(f"Autopolis {action} returned invalid JSON") from exc
    if not isinstance(body, dict) or body.get("ok") is False or body.get("status") == "failed":
        reason = str(body.get("error") or body.get("message") or "callback explicitly reported failure") if isinstance(body, dict) else "callback response was not an object"
        raise RuntimeError(f"Autopolis {action} was not accepted: {reason[:400]}")
    return body


def _render_provider_for_payload(payload: dict) -> str:
    if payload.get("private_test") is True:
        requested = str(payload.get("render_provider") or "motion_graphics").strip().lower()
        if requested != "motion_graphics":
            raise RuntimeError("Private test renders are restricted to motion_graphics")
        return requested

    if payload.get("provider_policy", "free_self_hosted_only") != "free_self_hosted_only":
        raise RuntimeError("Only the free_self_hosted_only provider policy is supported")
    if payload.get("allow_paid_providers") is True:
        raise RuntimeError("Paid providers are disabled by the free-only policy")

    pipeline = str(payload.get("video_pipeline") or "cinematic").strip().lower()
    engine = str(payload.get("render_engine") or "").strip().lower()
    if pipeline in {"motion-graphics", "explainer"}:
        return "motion_graphics"
    if pipeline == "3d" and engine == "blender":
        return "blender"
    if pipeline == "editing" and engine == "ffmpeg-editor":
        return "ffmpeg_editor"
    if pipeline == "talking-head":
        raise RuntimeError("LivePortrait is intentionally not integrated in this phase")
    if pipeline == "anime":
        if engine != "colab-manual-gpu-wan21":
            raise RuntimeError("Anime must use the registered Colab manual-GPU Wan 2.1 lane")
        if os.getenv("WAN_ZEROGPU_FALLBACK_ENABLED", "false").strip().lower() in {"1", "true", "yes"}:
            return "hf_zerogpu"
        return "manual_gpu_wan"

    configured = os.getenv("VIDEO_RENDER_PROVIDER", "hf_zerogpu").strip().lower()
    if configured == "agnes_video":
        raise RuntimeError("Agnes paid or hosted provider is disabled by the free-only policy")
    if configured not in {"hf_zerogpu", "ai_video_studio", "ltx_zerogpu"}:
        raise RuntimeError("Configured provider is not allowed by the free-only policy")
    return configured


def _provider_mode_for_provider(provider: str) -> str:
    provider = str(provider or "").strip().lower()
    if provider in {"hf_zerogpu", "ltx_zerogpu"}:
        return "free"
    if provider in {"ai_video_studio", "motion_graphics", "blender", "ffmpeg_editor"}:
        return "self-hosted"
    if provider == "manual_gpu_wan":
        return "manual"
    raise RuntimeError("Renderer cannot certify this provider as free or self-hosted")


def render_and_callback(job_id: str):
    job = get_job(job_id)
    if not job:
        raise RuntimeError("Render job disappeared from local queue")
    payload = json.loads(job["payload"])
    script = payload["script"]
    provider = payload.get("resolved_provider") or _render_provider_for_payload(payload)
    resolution = payload.get("resolution", "source")
    render_source = _select_render_source(provider, resolution)
    pipeline = str(payload.get("video_pipeline") or "cinematic").strip().lower()
    visual_script = script
    if pipeline == "anime":
        visual_script = "Original 2D anime animation style, expressive character acting, coherent line art and cel shading. " + script
    elif pipeline == "cinematic":
        visual_script = "Cinematic visual storytelling, natural motion, coherent subjects and deliberate camera movement. " + script
    if render_source == "ai_video_studio":
        word_count = len(script.split())
        is_reel = payload.get("deliverable_type") == "reel"
        scenes = max(3, min(6 if is_reel else 12, (word_count + 69) // 70))
        skill_id = os.getenv("AI_VIDEO_STUDIO_SOCIAL_SKILL_ID") if is_reel else os.getenv("AI_VIDEO_STUDIO_SKILL_ID")
        if is_reel and not skill_id:
            raise RuntimeError("Set AI_VIDEO_STUDIO_SOCIAL_SKILL_ID to a verified vertical/reel skill before rendering reel tasks")
        project_response = _studio_request("POST", "/projects/", json={
            "name": payload["title"], "topic": payload["title"], "script": visual_script,
            "voice": os.getenv("AI_VIDEO_STUDIO_VOICE", "af_sarah"),
            "num_scenes": scenes, "skill_id": skill_id or None,
        }).json()
        project_id = project_response.get("id")
        if not project_id:
            raise RuntimeError("AI Video Studio did not return project id")
        _studio_request("POST", "/generation/start", json={
            "project_id": project_id,
            "render_opts": _studio_render_options(resolution),
        })
        deadline = time.time() + int(os.getenv("AI_VIDEO_STUDIO_TIMEOUT_SECONDS", "28800"))
        while time.time() < deadline:
            project = _studio_request("GET", f"/projects/{quote(project_id, safe='')}").json()
            status = str(project.get("status", "")).lower()
            if status == "done":
                break
            if status == "error":
                raise RuntimeError("AI Video Studio project failed: " + str(project.get("error") or "unknown error")[:400])
            time.sleep(15)
        else:
            raise RuntimeError("AI Video Studio render exceeded configured timeout")

    with tempfile.TemporaryDirectory(prefix="autopolis-video-") as temp:
        reference_frames = None
        if payload.get("reference_url"):
            if render_source != "hf_zerogpu":
                raise RuntimeError("Reference-video matching is currently supported only by the verified HF ZeroGPU image-to-video path")
            reference_frames = _download_reference_frames(
                str(payload["reference_url"]), temp,
                max(1, min(8, len(_scene_prompts(script, limit=int(os.getenv("HF_ZEROGPU_SCENE_WORDS", "42")))))),
            )
        source = os.path.join(temp, "studio-output.mp4")
        voice_audio = os.path.join(temp, "voicestudio-narration.wav")
        final = os.path.join(temp, "autopolis-final.mp4")
        if render_source == "blender":
            blender_result = run_blender_adapter(payload, temp)
            source = blender_result["video"]
            voice_audio = blender_result["narration_wav"]
            voice_provider = "Piper"
        elif render_source == "ffmpeg_editor":
            editor_result = run_ffmpeg_editor_adapter(payload, temp)
            source = editor_result["video"]
            if payload.get("audio_mix_path"):
                voice_audio = source
                voice_provider = "FFmpeg editor audio mix"
            else:
                voice_audio = os.path.join(temp, "voicestudio-narration.wav")
                voice_provider = "VoiceStudio"
        elif render_source == "hf_zerogpu":
            source = _render_with_hf_zerogpu(visual_script, payload["title"], payload["deliverable_type"], temp, reference_frames)
        elif render_source == "agnes_video":
            source = _render_with_agnes_video(script, payload["title"], payload["deliverable_type"], temp)
        elif render_source == "ltx_zerogpu":
            source = _render_with_ltx_zerogpu(
                visual_script, payload["title"], payload["deliverable_type"], resolution, temp,
            )
        elif render_source == "motion_graphics":
            source = _render_with_motion_graphics(
                script, payload["title"], payload["deliverable_type"], resolution, temp,
            )
        else:
            _download_studio_video(project_id, source)
        source_qc = _probe(source, require_audio=False)
        _validate_resolution_qc(source_qc, resolution, payload["deliverable_type"])
        if render_source != "blender" and not (render_source == "ffmpeg_editor" and payload.get("audio_mix_path")):
            voice_provider = "VoiceStudio"
            try:
                _generate_voice_studio_audio(script, voice_audio)
            except Exception as voice_error:
                if not _hf_tts_fallback_enabled():
                    raise RuntimeError(
                        "VoiceStudio TTS failed; HF Kokoro fallback is disabled: "
                        + str(voice_error)[:400]
                    ) from voice_error
                try:
                    _generate_kokoro_hf_audio(script, voice_audio)
                    voice_provider = "Kokoro-HF-fallback"
                except Exception as fallback_error:
                    raise RuntimeError(
                        "VoiceStudio TTS failed and Kokoro fallback failed: "
                        + str(voice_error)[:250] + " | " + str(fallback_error)[:250]
                    ) from fallback_error
        voice_duration = _probe_audio_duration(voice_audio)
        subtitle_path = None
        caption_error = None
        caption_source = None
        try:
            subtitle_path = _transcribe_voice_studio_audio(voice_audio, os.path.join(temp, "captions.srt"))
            if subtitle_path:
                caption_source = "voice_transcription"
        except Exception as caption_exc:
            caption_error = str(caption_exc)[:300]
        if not subtitle_path:
            estimated_captions = _script_to_srt(script, voice_duration)
            if estimated_captions:
                subtitle_path = os.path.join(temp, "captions-script.srt")
                with open(subtitle_path, "w", encoding="utf-8") as captions:
                    captions.write(estimated_captions)
                caption_source = "script_estimated_timing"
        if resolution != "source":
            _validate_visual_coverage(source_qc["duration_seconds"], voice_duration)
        _compress_video(source, voice_audio, final, source_qc["duration_seconds"], voice_duration, subtitle_path)
        qc = _probe(final)
        _validate_narration_coverage(qc["duration_seconds"], voice_duration)
        _validate_resolution_qc(qc, resolution, payload["deliverable_type"])
        qc["resolution_profile"] = resolution
        qc["render_provider"] = render_source
        qc["source_width"] = source_qc["width"]
        qc["source_height"] = source_qc["height"]
        qc["size_bytes"] = os.path.getsize(final)
        qc["artifact_sha256"] = _sha256_file(final)
        qc["captions_burned"] = bool(subtitle_path)
        if caption_source:
            qc["caption_source"] = caption_source
        if caption_error:
            qc["caption_error"] = caption_error
        qc["voice_provider"] = voice_provider
        qc["voice_model"] = os.getenv("VOICE_STUDIO_MODEL", "phone-selected" if voice_provider == "VoiceStudio" and os.getenv("VOICE_STUDIO_TTS_MODE", "").lower() == "phone" else ("kokoro:" + os.getenv("KOKORO_HF_VOICE", "af_heart") if voice_provider.startswith("Kokoro") else "unconfigured"))
        qc["voice_duration_seconds"] = round(voice_duration, 2)
        qc["private_test"] = payload.get("private_test") is True
        if qc["size_bytes"] > MAX_VIDEO_BYTES:
            raise RuntimeError("QC failed: final video exceeds 100 MB")
        media_url = _upload_to_autopolis_storage(final, int(payload["task_id"]), job_id)

    callback_url = check_callback_url(str(payload["callback_url"]))
    callback_token = os.getenv("VIDEO_RENDERER_CALLBACK_TOKEN", "")
    if not callback_token:
        raise RuntimeError("VIDEO_RENDERER_CALLBACK_TOKEN is required on the worker")
    callback_body = {
        "job_id": job_id, "task_id": int(payload["task_id"]), "job_created_at": int(job.get("created_at") or 0),
        "provider": "private_test" if payload.get("private_test") is True else "external",
        "private_test": payload.get("private_test") is True,
        "video_url": media_url, "qc_passed": True, "qc_report": qc,
    }
    if payload.get("dispatch_started_at_ms") is not None:
        callback_body["dispatch_started_at_ms"] = int(payload["dispatch_started_at_ms"])
    if qc.get("artifact_sha256"):
        callback_body["artifact_sha256"] = qc["artifact_sha256"]
    callback = requests.post(callback_url, headers={"authorization": "Bearer " + callback_token},
                             json=callback_body, timeout=120)
    callback_result = _validate_callback_response(callback, "render callback")
    return {"video_url": media_url, "qc_report": qc, "callback_status": callback.status_code,
            "callback_result": callback_result}


def retry_callback_for_job(job_id: str) -> dict:
    job = get_job(job_id)
    if not job or job["status"] != "done" or not job["result"]:
        raise RuntimeError("Only a completed render with a stored video URL can retry its callback")
    payload = json.loads(job["payload"])
    result = json.loads(job["result"])
    video_url = result.get("video_url")
    qc_report = result.get("qc_report")
    callback_url = check_callback_url(str(payload.get("callback_url") or ""))
    callback_token = os.getenv("VIDEO_RENDERER_CALLBACK_TOKEN", "")
    if not callback_token:
        raise RuntimeError("VIDEO_RENDERER_CALLBACK_TOKEN is required on the worker")
    callback_body = {
        "job_id": job_id, "task_id": int(payload["task_id"]), "job_created_at": int(job.get("created_at") or 0),
        "provider": "private_test" if payload.get("private_test") is True else "external",
        "private_test": payload.get("private_test") is True,
        "video_url": video_url, "qc_passed": True, "qc_report": qc_report or {},
    }
    if payload.get("dispatch_started_at_ms") is not None:
        callback_body["dispatch_started_at_ms"] = int(payload["dispatch_started_at_ms"])
    if (qc_report or {}).get("artifact_sha256"):
        callback_body["artifact_sha256"] = (qc_report or {})["artifact_sha256"]
    response = requests.post(callback_url, headers={"authorization": "Bearer " + callback_token},
                             json=callback_body, timeout=120)
    return _validate_callback_response(response, "callback retry")


def process_next_job():
    queue_client = DurableQueueClient()
    queue_message = None
    queue_message_id = None
    job_id = None
    if queue_client.enabled:
        try:
            queue_message = queue_client.claim()
        except Exception:
            logger.exception("Could not claim a durable render queue message; checking legacy local jobs")

    if queue_message:
        queue_message_id = int(queue_message["msg_id"])
        try:
            job_id, cache_status = cache_claimed_job(queue_message)
        except Exception:
            logger.exception("Invalid durable render queue message_id=%s; discarding poison message", queue_message_id)
            try:
                queue_client.ack(queue_message_id)
            except Exception:
                logger.exception("Could not acknowledge invalid durable render message_id=%s", queue_message_id)
            return True
        if cache_status == "done":
            try:
                retry_callback_for_job(job_id)
                if not queue_client.ack(queue_message_id):
                    logger.warning("Completed render queue message was not acknowledged message_id=%s", queue_message_id)
            except Exception:
                logger.exception("Could not retry callback/ack completed render message_id=%s", queue_message_id)
            return True
        if cache_status == "failed_callback_accepted":
            try:
                if not queue_client.ack(queue_message_id):
                    logger.warning("Failed render queue message was not acknowledged message_id=%s", queue_message_id)
            except Exception:
                logger.exception("Could not acknowledge previously failed render message_id=%s", queue_message_id)
            return True
    else:
        now = int(time.time())
        with sqlite3.connect(DB_PATH) as db:
            db.row_factory = sqlite3.Row
            row = db.execute(
                "select job_id from jobs where status='queued' and idempotency_key not like 'pgmq:%' order by created_at limit 1"
            ).fetchone()
            if not row:
                return False
            job_id = row["job_id"]
            changed = db.execute(
                "update jobs set status='running',updated_at=? where job_id=? and status='queued'",
                (now, job_id),
            ).rowcount
            if not changed:
                return True

    job = get_job(job_id)
    if not job:
        logger.error("Claimed render job is missing from local cache job_id=%s", job_id)
        return True
    task_id = int(job["task_id"])
    heartbeat_stop = threading.Event()
    heartbeat_thread = None
    if queue_message_id:
        heartbeat_thread = threading.Thread(
            target=_queue_heartbeat_loop,
            args=(queue_client, queue_message_id, heartbeat_stop),
            daemon=True,
        )
        heartbeat_thread.start()

    try:
        result = render_and_callback(job_id)
        with sqlite3.connect(DB_PATH) as db:
            db.execute(
                "update jobs set status='done',result=?,error=null,updated_at=? where job_id=?",
                (json.dumps(result), int(time.time()), job_id),
            )
        if queue_message_id:
            try:
                if not queue_client.ack(queue_message_id):
                    logger.warning("Completed render message remains queued for redelivery message_id=%s", queue_message_id)
            except Exception:
                logger.exception("Could not acknowledge completed render message_id=%s", queue_message_id)
        logger.info("Render job completed job_id=%s task_id=%s", job_id, task_id)
    except Exception as exc:
        error_message = str(exc)[:1000]
        logger.exception("Render job failed job_id=%s task_id=%s error=%s", job_id, task_id, error_message)
        with sqlite3.connect(DB_PATH) as db:
            db.execute(
                "update jobs set status='failed',error=?,updated_at=? where job_id=?",
                (error_message, int(time.time()), job_id),
            )
        callback_accepted = False
        try:
            failed_job = get_job(job_id)
            if not failed_job:
                raise RuntimeError("Failed render job disappeared before callback")
            payload = json.loads(failed_job["payload"])
            callback_url = check_callback_url(str(payload.get("callback_url") or ""))
            callback_token = os.getenv("VIDEO_RENDERER_CALLBACK_TOKEN", "").strip()
            if not callback_token:
                raise RuntimeError("VIDEO_RENDERER_CALLBACK_TOKEN is required for failure callback")
            callback_body = {
                "job_id": job_id,
                "task_id": task_id,
                "job_created_at": int(failed_job.get("created_at") or 0),
                "provider": "private_test" if payload.get("private_test") is True else "external",
                "private_test": payload.get("private_test") is True,
                "qc_passed": False,
                "error": error_message,
            }
            if payload.get("dispatch_started_at_ms") is not None:
                callback_body["dispatch_started_at_ms"] = int(payload["dispatch_started_at_ms"])
            response = requests.post(
                callback_url,
                headers={"authorization": "Bearer " + callback_token},
                json=callback_body,
                timeout=120,
            )
            response.raise_for_status()
            callback_result = response.json()
            if not isinstance(callback_result, dict) or callback_result.get("ok") is not True:
                raise RuntimeError("Autopolis failure callback did not confirm acceptance")
            callback_accepted = True
            logger.info("Render failure callback accepted job_id=%s task_id=%s", job_id, task_id)
        except Exception as callback_error:
            logger.exception("Render failure callback failed job_id=%s error=%s", job_id, str(callback_error)[:500])

        if queue_message_id and callback_accepted:
            with sqlite3.connect(DB_PATH) as db:
                db.execute(
                    "update jobs set status='failed_callback_accepted',updated_at=? where job_id=?",
                    (int(time.time()), job_id),
                )
            try:
                if not queue_client.ack(queue_message_id):
                    logger.warning("Failed render message remains queued for redelivery message_id=%s", queue_message_id)
            except Exception:
                logger.exception("Could not acknowledge failed render message_id=%s", queue_message_id)
    finally:
        if heartbeat_thread:
            heartbeat_stop.set()
            heartbeat_thread.join(timeout=2)
    return True


async def worker_loop():
    while True:
        worked = await asyncio.to_thread(process_next_job)
        if not worked:
            await asyncio.sleep(2)


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    worker = asyncio.create_task(worker_loop())
    yield
    worker.cancel()
    try:
        await worker
    except asyncio.CancelledError:
        pass


app = FastAPI(
    title="Autopolis GPU Render Worker", version="0.1.0", lifespan=lifespan,
    docs_url=None, redoc_url=None, openapi_url=None,
)


@app.get("/")
@app.get("/health")
def health():
    return {"ok": True, "service": "autopolis-video-render-worker"}


@app.post("/v1/audio/previews")
def create_audio_preview(body: AudioPreviewRequest, authorization: str | None = Header(default=None)):
    if not authorized(authorization):
        raise HTTPException(status_code=401, detail="Renderer token required")
    job_id = "audio-" + uuid.uuid4().hex
    try:
        with tempfile.TemporaryDirectory(prefix="autopolis-audio-preview-") as temp:
            audio_path = os.path.join(temp, "preview.wav")
            _generate_voice_studio_audio(body.script, audio_path, voice_override=body.voice)
            audio_url = _upload_audio_preview_to_autopolis_storage(audio_path, body.task_id, job_id)
        return {"task_id": body.task_id, "job_id": job_id, "preview_kind": "audio", "audio_url": audio_url}
    except Exception as exc:
        logger.exception("Audio preview generation failed task_id=%s", body.task_id)
        raise HTTPException(status_code=502, detail="VoiceStudio audio preview failed: " + str(exc)[:400]) from exc


@app.post("/v1/jobs", status_code=202)
def create_job(body: RenderJobRequest, authorization: str | None = Header(default=None),
               idempotency_key: str | None = Header(default=None, alias="Idempotency-Key")):
    if not authorized(authorization):
        raise HTTPException(status_code=401, detail="Renderer token required")
    if not idempotency_key or len(idempotency_key) > 200:
        raise HTTPException(status_code=400, detail="A valid Idempotency-Key is required")
    try:
        callback = check_callback_url(str(body.callback_url))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    payload = body.model_dump(mode="json")
    payload["callback_url"] = callback
    try:
        configured_provider = _render_provider_for_payload(payload)
        if configured_provider == "manual_gpu_wan":
            manual_id = "manual-wan-" + hashlib.sha256(idempotency_key.encode("utf-8")).hexdigest()[:24]
            return {"job_id": manual_id, "status": "awaiting_manual_gpu", "provider": "colab-wan21-manual",
                    "provider_mode": "manual", "notebook": "notebooks/Autopolis_Wan21_Anime_Colab.ipynb",
                    "receipt_required": True}
        resolved_provider = _select_render_source(configured_provider, body.resolution)
        provider_mode = _provider_mode_for_provider(resolved_provider)
    except RuntimeError as exc:
        raise HTTPException(status_code=422, detail=str(exc)[:400]) from exc
    payload["resolved_provider"] = resolved_provider
    job_id, status = enqueue_job(idempotency_key, payload)
    if status == "done":
        try:
            callback_result = retry_callback_for_job(job_id)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=str(exc)[:500]) from exc
        return {"job_id": job_id, "status": "done", "callback_status": callback_result.get("status"),
                "provider": resolved_provider, "provider_mode": provider_mode}
    return {"job_id": job_id, "status": status, "provider": resolved_provider, "provider_mode": provider_mode}


@app.get("/v1/jobs/{job_id}")
def read_job(job_id: str, authorization: str | None = Header(default=None)):
    if not authorized(authorization):
        raise HTTPException(status_code=401, detail="Renderer token required")
    job = get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return {"job_id": job_id, "task_id": job["task_id"], "status": job["status"],
            "result": json.loads(job["result"]) if job["result"] else None, "error": job["error"]}
