"""Authenticated ComfyUI bridge for task-scoped Open Genjutsu recast jobs.

Run as a separate GPU worker service. It advertises Genjutsu only when a real ComfyUI
endpoint and an administrator-supplied, inspected API workflow are configured.
"""
import asyncio
import copy
import hashlib
import hmac
import json
import os
import re
import sqlite3
import shutil
import subprocess
import tempfile
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlparse, urlencode, unquote

import requests
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field, field_validator

DB_PATH = os.getenv("MEDIA_TOOL_WORKER_DB", "/data/media-tool-worker.sqlite")
MAX_VIDEO_BYTES = 50 * 1024 * 1024
MAX_IMAGE_BYTES = 10 * 1024 * 1024
MAX_OUTPUT_BYTES = 100 * 1024 * 1024
VIDEO_EXTENSIONS = {".mp4", ".mov", ".webm"}
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}


def safe_relative_path(value: str) -> bool:
    if not isinstance(value, str) or not value or len(value) > 500 or value.startswith("/") or chr(0) in value or chr(92) in value:
        return False
    parts = value.split("/")
    return all(part and part not in {".", ".."} for part in parts)


def validate_media_paths(task_id: int, company_id: int, input_paths: list[str]) -> list[str]:
    if not isinstance(input_paths, list) or not 2 <= len(input_paths) <= 6:
        raise ValueError("Genjutsu needs one driving video and 1–5 reference clips/images")
    expected_prefix = f"company/{int(company_id)}/tasks/{int(task_id)}/"
    validated = []
    for index, path in enumerate(input_paths):
        if not safe_relative_path(path) or not path.startswith(expected_prefix):
            raise ValueError("Media object is outside the assigned task/company scope")
        relative = path[len(expected_prefix):].split("/")
        if len(relative) != 2 or not re.fullmatch(r"[0-9a-f-]{36}", relative[0], re.I):
            raise ValueError("Invalid task media object key")
        extension = Path(relative[1]).suffix.lower()
        if index == 0 and extension not in VIDEO_EXTENSIONS:
            raise ValueError("First Genjutsu input must be a driving video")
        if index > 0 and extension not in IMAGE_EXTENSIONS and extension not in VIDEO_EXTENSIONS:
            raise ValueError("Genjutsu references must be MP4/MOV/WebM videos or PNG/JPEG/WebP images")
        validated.append(path)
    return validated


def validate_media_mapping(task_id: int, company_id: int, input_paths: list[str],
                           media_inputs: list[dict], supabase_url: str) -> list[dict]:
    if not isinstance(input_paths, list) or not 2 <= len(input_paths) <= 6:
        raise ValueError("Genjutsu needs one driving video and 1–5 reference images")
    if not isinstance(media_inputs, list) or len(media_inputs) != len(input_paths):
        raise ValueError("Every Genjutsu input must have a signed media URL")
    expected_prefix = f"company/{int(company_id)}/tasks/{int(task_id)}/"
    expected_host = urlparse(supabase_url).netloc.lower()
    if not expected_host:
        raise ValueError("SUPABASE_URL is required to validate signed media URLs")
    result = []
    for index, (path, item) in enumerate(zip(input_paths, media_inputs)):
        if not safe_relative_path(path) or not path.startswith(expected_prefix):
            raise ValueError("Media object is outside the assigned task/company scope")
        relative = path[len(expected_prefix):].split("/")
        if len(relative) != 2 or not re.fullmatch(r"[0-9a-f-]{36}", relative[0], re.I):
            raise ValueError("Invalid task media object key")
        extension = Path(relative[1]).suffix.lower()
        if index == 0 and extension not in VIDEO_EXTENSIONS:
            raise ValueError("First Genjutsu input must be a driving video")
        if index > 0 and extension not in IMAGE_EXTENSIONS and extension not in VIDEO_EXTENSIONS:
            raise ValueError("Genjutsu references must be MP4/MOV/WebM videos or PNG/JPEG/WebP images")
        if not isinstance(item, dict) or item.get("path") != path:
            raise ValueError("Media path-to-URL mapping mismatch")
        url = urlparse(str(item.get("signed_url") or ""))
        expected_object_url_path = "/storage/v1/object/sign/autopolis-company-media/" + path
        if (url.scheme != "https" or url.netloc.lower() != expected_host or unquote(url.path) != expected_object_url_path):
            raise ValueError("Signed media URL must be HTTPS from Supabase and match the exact private object path")
        result.append({"path": path, "signed_url": item["signed_url"], "extension": extension})
    return result


def validate_bindings(bindings: dict, workflow: dict, reference_count: int) -> dict:
    if not isinstance(bindings, dict) or not isinstance(workflow, dict):
        raise ValueError("Genjutsu workflow/bindings must be JSON objects")
    nodes = workflow.get("prompt") if isinstance(workflow.get("prompt"), dict) else workflow
    if not isinstance(nodes, dict) or not nodes:
        raise ValueError("Workflow must be a non-empty ComfyUI API graph")
    video = bindings.get("video")
    refs = bindings.get("reference_images")
    output_ids = bindings.get("output_node_ids")
    if not isinstance(video, dict) or not isinstance(refs, list) or len(refs) < reference_count:
        raise ValueError("Workflow bindings must map a video and every selected reference media input")
    if not isinstance(output_ids, list) or not output_ids:
        raise ValueError("Workflow bindings must declare output_node_ids")
    required = [video, *refs[:reference_count]]
    for binding in required:
        node_id = str(binding.get("node_id", "")) if isinstance(binding, dict) else ""
        input_name = str(binding.get("input", "")) if isinstance(binding, dict) else ""
        if node_id not in nodes or not input_name or not isinstance(nodes[node_id].get("inputs"), dict) or input_name not in nodes[node_id]["inputs"]:
            raise ValueError("Workflow binding points to a missing node/input")
    for node_id in output_ids:
        if str(node_id) not in nodes:
            raise ValueError("Workflow output_node_ids contains an unknown node")
    for optional in ("prompt", "seed", "width", "height", "frames"):
        binding = bindings.get(optional)
        if binding:
            node_id, input_name = str(binding.get("node_id", "")), str(binding.get("input", ""))
            if node_id not in nodes or input_name not in nodes[node_id].get("inputs", {}):
                raise ValueError("Workflow optional " + optional + " binding points to a missing node/input")
    return {"video": video, "reference_images": refs[:reference_count],
            "prompt": bindings.get("prompt"), "seed": bindings.get("seed"),
            "width": bindings.get("width"), "height": bindings.get("height"), "frames": bindings.get("frames"),
            "output_node_ids": [str(value) for value in output_ids]}


def authorized(header: str | None) -> bool:
    expected = os.getenv("MEDIA_TOOL_WORKER_TOKEN", "").strip()
    return bool(expected and header and hmac.compare_digest(header, "Bearer " + expected))


def check_workflow_object_info(workflow: dict, object_info: dict) -> dict:
    graph = workflow.get("prompt") if isinstance(workflow.get("prompt"), dict) else workflow
    missing_nodes = sorted({str(node.get("class_type")) for node in graph.values()
                            if isinstance(node, dict) and node.get("class_type") and str(node.get("class_type")) not in object_info})
    model_fields = {
        "UNETLoader": ("unet_name",), "CLIPLoader": ("clip_name",),
        "VAELoader": ("vae_name",), "CLIPVisionLoader": ("clip_name",),
        "DWPreprocessor": ("bbox_detector", "pose_estimator"),
    }
    missing_models = []
    for node in graph.values():
        if not isinstance(node, dict):
            continue
        class_type = str(node.get("class_type") or "")
        schema = object_info.get(class_type, {})
        inputs = schema.get("input", {}) if isinstance(schema, dict) else {}
        node_inputs = node.get("inputs", {})
        for field in model_fields.get(class_type, ()):
            expected = node_inputs.get(field)
            if not isinstance(expected, str) or not expected:
                continue
            spec = None
            for section in ("required", "optional"):
                fields = inputs.get(section, {}) if isinstance(inputs, dict) else {}
                if isinstance(fields, dict) and field in fields:
                    spec = fields[field]
                    break
            options = None
            if isinstance(spec, list) and spec:
                if isinstance(spec[0], list):
                    options = spec[0]
                elif len(spec) > 1 and isinstance(spec[1], dict):
                    options = spec[1].get("options")
            if isinstance(options, list) and expected not in options:
                missing_models.append(f"{class_type}.{field}={expected}")
    return {"missing_nodes": missing_nodes, "missing_models": sorted(set(missing_models))}


def check_comfy_ready(config: dict) -> dict:
    try:
        stats = requests.get(config["comfy_url"] + "/system_stats", timeout=8)
        stats.raise_for_status()
        response = requests.get(config["comfy_url"] + "/object_info", timeout=30)
        response.raise_for_status()
        requirements = check_workflow_object_info(config["workflow"], response.json())
        return {"online": True, **requirements}
    except Exception as exc:
        return {"online": False, "error": str(exc)[:200], "missing_nodes": [], "missing_models": []}


def worker_config() -> dict:
    comfy_url = os.getenv("GENJUTSU_COMFYUI_URL", "").strip().rstrip("/")
    workflow_path = os.getenv("GENJUTSU_WORKFLOW_PATH", "").strip()
    bindings_raw = os.getenv("GENJUTSU_BINDINGS_JSON", "").strip()
    bindings_path = os.getenv("GENJUTSU_BINDINGS_PATH", "").strip()
    supabase_url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    autopolis_url = os.getenv("AUTOPOLIS_PUBLIC_URL", "").strip().rstrip("/")
    comfy_input_dir = os.getenv("GENJUTSU_COMFYUI_INPUT_DIR", "").strip()
    comfy_output_dir = os.getenv("GENJUTSU_COMFYUI_OUTPUT_DIR", "").strip()
    token = os.getenv("MEDIA_TOOL_WORKER_TOKEN", "").strip()
    if not all((comfy_url, workflow_path, (bindings_raw or bindings_path), supabase_url, autopolis_url, comfy_input_dir, comfy_output_dir, token)) or not Path(comfy_input_dir).is_dir() or not Path(comfy_output_dir).is_dir():
        return {"configured": False}
    parsed = urlparse(comfy_url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc or parsed.username or parsed.password:
        return {"configured": False}
    try:
        bindings = json.loads(Path(bindings_path).read_text(encoding="utf-8")) if bindings_path else json.loads(bindings_raw)
        workflow = json.loads(Path(workflow_path).read_text(encoding="utf-8"))
        checked = validate_bindings(bindings, workflow, 1)
        if not all(checked.get(key) for key in ("width", "height", "frames")):
            return {"configured": False}
    except Exception:
        return {"configured": False}
    return {"configured": True, "comfy_url": comfy_url, "workflow_path": workflow_path,
            "bindings": bindings, "workflow": workflow, "supabase_url": supabase_url,
            "autopolis_url": autopolis_url, "comfy_input_dir": comfy_input_dir, "comfy_output_dir": comfy_output_dir, "token": token}


class MediaInput(BaseModel):
    path: str = Field(min_length=1, max_length=500)
    signed_url: str = Field(min_length=1, max_length=3000)
    expires_in_seconds: int = Field(default=1800, ge=1, le=3600)


class MediaJobRequest(BaseModel):
    task_id: int = Field(gt=0)
    company_id: int = Field(gt=0)
    action: str
    request: str = Field(min_length=1, max_length=8000)
    project_path: str = Field(default="", max_length=240)
    input_paths: list[str] = Field(min_length=2, max_length=6)
    files: list[dict] = Field(default_factory=list, max_length=100)

    @field_validator("action")
    @classmethod
    def require_genjutsu(cls, value: str) -> str:
        if value != "genjutsu_recast":
            raise ValueError("This bridge only accepts genjutsu_recast")
        return value


def init_db():
    Path(DB_PATH).parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(DB_PATH) as db:
        db.execute("""create table if not exists media_jobs (
          job_id text primary key, idempotency_key text not null unique,
          task_id integer not null, company_id integer not null, action text not null,
          payload text not null, status text not null, result text, error text,
          created_at integer not null, updated_at integer not null
        )""")
        db.execute("create index if not exists media_jobs_status_created on media_jobs(status,created_at)")


def get_job(job_id: str):
    with sqlite3.connect(DB_PATH) as db:
        db.row_factory = sqlite3.Row
        row = db.execute("select * from media_jobs where job_id=?", (job_id,)).fetchone()
        return dict(row) if row else None


def enqueue_job(body: dict) -> tuple[str, str]:
    key = hashlib.sha256(json.dumps({
        "task_id": body["task_id"], "company_id": body["company_id"], "action": body["action"],
        "input_paths": body["input_paths"], "request": body["request"],
    }, sort_keys=True).encode()).hexdigest()
    now = int(time.time())
    with sqlite3.connect(DB_PATH) as db:
        db.row_factory = sqlite3.Row
        existing = db.execute("select job_id,status from media_jobs where idempotency_key=?", (key,)).fetchone()
        if existing:
            if existing["status"] == "failed":
                db.execute("update media_jobs set status='queued',result=null,error=null,updated_at=? where job_id=?",
                           (now, existing["job_id"]))
                return existing["job_id"], "queued"
            return existing["job_id"], existing["status"]
        job_id = str(uuid.uuid4())
        db.execute("insert into media_jobs(job_id,idempotency_key,task_id,company_id,action,payload,status,created_at,updated_at) values(?,?,?,?,?,?,?,?,?)",
                   (job_id,key,body["task_id"],body["company_id"],body["action"],json.dumps(body),"queued",now,now))
        return job_id, "queued"


def request_signed_media_inputs(config: dict, task_id: int, company_id: int, input_paths: list[str]) -> list[dict]:
    validate_media_paths(task_id, company_id, input_paths)
    response = requests.post(config["autopolis_url"] + "/api/company-media-input",
        headers={"authorization": "Bearer " + config["token"], "content-type": "application/json"},
        json={"task_id": task_id, "company_id": company_id, "input_paths": input_paths},
        timeout=60)
    if not response.ok:
        raise RuntimeError(f"Autopolis could not sign private task media (HTTP {response.status_code})")
    payload = response.json()
    media_inputs = payload.get("media_inputs")
    return validate_media_mapping(task_id, company_id, input_paths, media_inputs, config["supabase_url"])


def download_media_inputs(job_id: str, task_id: int, company_id: int, input_paths: list[str],
                         media_inputs: list[dict], supabase_url: str, target_dir: str) -> list[str]:
    mapping = validate_media_mapping(task_id, company_id, input_paths, media_inputs, supabase_url)
    downloaded = []
    for index, item in enumerate(mapping):
        extension = item["extension"]
        is_video = extension in VIDEO_EXTENSIONS
        limit = MAX_VIDEO_BYTES if is_video else MAX_IMAGE_BYTES
        filename = f"source-{index:02d}{extension}"
        target = os.path.join(target_dir, filename)
        with requests.get(item["signed_url"], stream=True, timeout=(20, 120), allow_redirects=False) as response:
            if response.status_code != 200:
                raise RuntimeError(f"Private media download failed with HTTP {response.status_code}")
            content_type = response.headers.get("content-type", "").split(";")[0].lower()
            expected_types = {"video/mp4", "video/quicktime", "video/webm"} if is_video else {"image/png", "image/jpeg", "image/webp"}
            if content_type and content_type not in expected_types and content_type != "application/octet-stream":
                raise RuntimeError("Private media object MIME does not match its extension")
            length = response.headers.get("content-length")
            if length and int(length) > limit:
                raise RuntimeError("Private media input exceeds the configured size limit")
            written = 0
            with open(target, "wb") as output:
                for chunk in response.iter_content(chunk_size=1024 * 1024):
                    if not chunk:
                        continue
                    written += len(chunk)
                    if written > limit:
                        raise RuntimeError("Private media input exceeded the streaming size limit")
                    output.write(chunk)
        if written <= 0:
            raise RuntimeError("Private media input is empty")
        downloaded.append(target)
    return downloaded


def upload_to_comfy(comfy_url: str, source_path: str, filename: str, subfolder: str) -> str:
    extension = Path(filename).suffix.lower()
    mime = {
        ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
        ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
    }.get(extension)
    if not mime:
        raise RuntimeError("Unsupported media type for ComfyUI upload")
    with open(source_path, "rb") as media:
        response = requests.post(comfy_url + "/upload/image",
            files={"image": (filename, media, mime)},
            data={"type": "input", "subfolder": subfolder, "overwrite": "false"},
            timeout=(20, 300))
    if not response.ok:
        raise RuntimeError(f"ComfyUI media upload failed with HTTP {response.status_code}")
    payload = response.json()
    name = str(payload.get("name") or "")
    folder = str(payload.get("subfolder") or "")
    if not name or Path(name).name != name or chr(92) in name or ".." in name or folder.startswith("/") or ".." in folder.split("/"):
        raise RuntimeError("ComfyUI returned an unsafe uploaded media name")
    if folder != subfolder:
        raise RuntimeError("ComfyUI did not place uploaded media in the task-specific cleanup folder")
    return folder + "/" + name


def is_production_ready(visual_recast_ready: bool, audio_completed: bool) -> bool:
    return bool(visual_recast_ready and audio_completed)


def should_keep_source_audio(request: str, source_has_audio: bool) -> bool:
    return bool(source_has_audio and "[keep-source-audio]" in str(request or "").lower())


def build_genjutsu_prompt(request: str) -> str:
    user_request = str(request or "").strip()
    for marker in ("[PREVIEW-ONLY]", "[KEEP-SOURCE-AUDIO]", "[SILENT-DELIVERABLE]"):
        user_request = user_request.replace(marker, "").strip()
    production_direction = (
        "High-fidelity cinematic motion recast. Use the supplied character reference as the identity/design guide. "
        "Preserve the driving video's original action, body motion, timing, camera movement, framing, perspective, "
        "environment and lighting unless the user explicitly asks to change them. Maintain stable face, costume, "
        "silhouette, anatomy and materials across every frame. Keep hands and limbs coherent; avoid flicker, warping, "
        "ghosting, texture swimming, extra limbs, unwanted text, logos and abrupt scene changes. Do not invent new shots "
        "or alter the edit. Source audio is omitted by default; preserve it only when an explicit owner-authorized audio flag is present."
    )
    return (user_request + "\n\n" + production_direction).strip()


def bind_workflow(workflow: dict, bindings: dict, uploaded_paths: list[str], prompt: str, seed: int,
                   width: int | None = None, height: int | None = None, frames: int | None = None) -> dict:
    graph = copy.deepcopy(workflow.get("prompt") if isinstance(workflow.get("prompt"), dict) else workflow)
    checked = validate_bindings(bindings, graph, len(uploaded_paths) - 1)
    video = checked["video"]
    graph[str(video["node_id"])]["inputs"][str(video["input"])] = uploaded_paths[0]
    for binding, path in zip(checked["reference_images"], uploaded_paths[1:]):
        graph[str(binding["node_id"])]["inputs"][str(binding["input"])] = path
    values = {"prompt": prompt, "seed": seed, "width": width, "height": height, "frames": frames}
    for name, value in values.items():
        binding = checked.get(name)
        if binding and value is not None:
            graph[str(binding["node_id"])]["inputs"][str(binding["input"])] = value
    return graph


def ffprobe(path: str) -> dict:
    command = [os.getenv("FFPROBE_BINARY", "ffprobe"), "-v", "error", "-show_streams", "-show_format", "-of", "json", path]
    result = subprocess.run(command, capture_output=True, text=True, timeout=120, check=True)
    data = json.loads(result.stdout)
    video = next((stream for stream in data.get("streams", []) if stream.get("codec_type") == "video"), None)
    if not video:
        raise RuntimeError("QC failed: output contains no video stream")
    duration = float(data.get("format", {}).get("duration") or video.get("duration") or 0)
    width, height = int(video.get("width") or 0), int(video.get("height") or 0)
    if duration <= 0 or width <= 0 or height <= 0:
        raise RuntimeError("QC failed: invalid video duration or dimensions")
    return {"duration_seconds": round(duration, 3), "width": width, "height": height,
            "video_codec": str(video.get("codec_name") or ""), "has_audio": any(s.get("codec_type") == "audio" for s in data.get("streams", []))}


def upload_output_to_autopolis(path: str, task_id: int, company_id: int, job_id: str) -> dict:
    base = os.getenv("AUTOPOLIS_PUBLIC_URL", "").rstrip("/")
    token = os.getenv("MEDIA_TOOL_WORKER_TOKEN", "").strip()
    if not base or not token:
        raise RuntimeError("Autopolis output storage API is not configured")
    size = os.path.getsize(path)
    if size <= 0 or size > MAX_OUTPUT_BYTES:
        raise RuntimeError("Final MP4 must be non-empty and no larger than 100 MB")
    digest = hashlib.sha256(Path(path).read_bytes()).hexdigest()
    body = {"task_id": task_id, "company_id": company_id, "job_id": job_id, "size_bytes": size, "sha256": digest}
    endpoint = base + "/api/company-media-output"
    headers = {"authorization": "Bearer " + token, "content-type": "application/json"}
    grant = requests.post(endpoint, headers=headers, json={**body, "action": "upload_url"}, timeout=60)
    if not grant.ok:
        raise RuntimeError(f"Autopolis output upload grant failed with HTTP {grant.status_code}")
    signed = grant.json()
    with open(path, "rb") as media:
        upload = requests.put(signed["signed_url"], data=media,
                              headers={"content-type": "video/mp4", "x-upsert": "false"}, timeout=(30, 900))
    if not upload.ok:
        raise RuntimeError(f"Private output upload failed with HTTP {upload.status_code}")
    complete = requests.post(endpoint, headers=headers, json={**body, "action": "complete", "path": signed["path"]}, timeout=60)
    if not complete.ok:
        raise RuntimeError(f"Autopolis output receipt verification failed with HTTP {complete.status_code}")
    return complete.json()


def resolve_comfy_output_path(output_dir: str, item: dict) -> Path:
    filename = str(item.get("filename") or "")
    subfolder = str(item.get("subfolder") or "")
    output_type = str(item.get("type") or "output")
    if output_type != "output" or not filename or Path(filename).name != filename or chr(92) in filename or ".." in filename:
        raise RuntimeError("ComfyUI output metadata is unsafe or not in the output directory")
    if subfolder and not safe_relative_path(subfolder):
        raise RuntimeError("ComfyUI output subfolder is unsafe")
    root = Path(output_dir).resolve()
    target = (root / subfolder / filename).resolve()
    if not target.is_relative_to(root):
        raise RuntimeError("ComfyUI output path escapes the configured output directory")
    return target


def cleanup_comfy_job_files(config: dict, subfolder: str, output_item: dict | None) -> None:
    input_root = Path(config["comfy_input_dir"]).resolve()
    input_target = (input_root / subfolder).resolve()
    if input_target.is_relative_to(input_root) and input_target.exists() and input_target.is_dir():
        shutil.rmtree(input_target, ignore_errors=True)
    if output_item:
        try:
            output_path = resolve_comfy_output_path(config["comfy_output_dir"], output_item)
            if output_path.is_file() and output_path.is_relative_to(Path(config["comfy_output_dir"]).resolve()):
                output_path.unlink()
        except Exception:
            pass


def compute_frame_plan(source_qc: dict) -> dict:
    duration = float(source_qc.get("duration_seconds") or 0)
    width, height = int(source_qc.get("width") or 0), int(source_qc.get("height") or 0)
    max_seconds = float(os.getenv("GENJUTSU_MAX_SOURCE_SECONDS", "4.8"))
    if duration < 1.0:
        raise RuntimeError("Driving clip must be at least 1 second")
    if duration > max_seconds:
        raise RuntimeError(f"Driving clip exceeds the {max_seconds:g}-second single-window recast limit")
    if width <= 0 or height <= 0:
        raise RuntimeError("Driving clip has invalid source dimensions")
    raw_frames = max(1, int(round(duration * 16)))
    frames = max(17, min(77, int((raw_frames - 1) / 4 + 0.5) * 4 + 1))
    portrait = height > width
    return {
        "frames": frames,
        "input_width": 480 if portrait else 832,
        "input_height": 832 if portrait else 480,
        "output_width": 1088 if portrait else 1920,
        "output_height": 1920 if portrait else 1088,
        "fps": 16,
    }


def extract_reference_frame(source_path: str, temp_dir: str, index: int) -> str:
    info = ffprobe(source_path)
    duration = float(info["duration_seconds"])
    max_reference_seconds = float(os.getenv("GENJUTSU_MAX_REFERENCE_SECONDS", "15"))
    if duration <= 0 or duration > max_reference_seconds:
        raise RuntimeError(f"Reference clip must be between 0 and {max_reference_seconds:g} seconds for midpoint frame extraction")
    timestamp = max(0.0, min(duration * 0.5, max(duration - 0.05, 0.0)))
    target = os.path.join(temp_dir, f"reference-frame-{index:02d}.jpg")
    command = [os.getenv("FFMPEG_BINARY", "ffmpeg"), "-hide_banner", "-loglevel", "error", "-y",
               "-ss", f"{timestamp:.3f}", "-i", source_path,
               "-vf", "scale=1024:1024:force_original_aspect_ratio=decrease",
               "-frames:v", "1", "-q:v", "2", target]
    subprocess.run(command, capture_output=True, text=True, timeout=120, check=True)
    if not os.path.isfile(target) or os.path.getsize(target) <= 0:
        raise RuntimeError("Could not extract a reference frame from the uploaded reference clip")
    return target


def prepare_source_video(source_path: str, temp_dir: str, source_qc: dict) -> tuple[str, dict]:
    plan = compute_frame_plan(source_qc)
    normalized = os.path.join(temp_dir, "driving-normalized.mp4")
    vf = (
        f"fps={plan['fps']},"
        f"scale={plan['input_width']}:{plan['input_height']}:force_original_aspect_ratio=decrease,"
        f"pad={plan['input_width']}:{plan['input_height']}:(ow-iw)/2:(oh-ih)/2:color=black,"
        f"setsar=1,tpad=stop_mode=clone:stop_duration=1,trim=end_frame={plan['frames']},setpts=PTS-STARTPTS"
    )
    command = [os.getenv("FFMPEG_BINARY", "ffmpeg"), "-hide_banner", "-loglevel", "error", "-y",
               "-i", source_path, "-vf", vf, "-an", "-frames:v", str(plan["frames"]),
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
               "-movflags", "+faststart", normalized]
    subprocess.run(command, capture_output=True, text=True, timeout=300, check=True)
    if not os.path.isfile(normalized) or os.path.getsize(normalized) <= 0:
        raise RuntimeError("FFmpeg source normalization did not produce a valid driving clip")
    return normalized, plan


def execute_genjutsu(job_id: str, payload: dict) -> dict:
    config = worker_config()
    if not config["configured"]:
        raise RuntimeError("Genjutsu worker is not configured with private ComfyUI, workflow, bindings and shared media directories")
    task_id, company_id = int(payload["task_id"]), int(payload["company_id"])
    signed_inputs = request_signed_media_inputs(config, task_id, company_id, payload["input_paths"])
    inputs = signed_inputs
    subfolder = f"autopolis/{company_id}/{task_id}/{job_id}"
    output_item = None
    try:
        with tempfile.TemporaryDirectory(prefix="autopolis-genjutsu-") as temp:
            sources = download_media_inputs(job_id, task_id, company_id, payload["input_paths"], inputs,
                                           config["supabase_url"], temp)
            source_qc = ffprobe(sources[0])
            normalized_source, frame_plan = prepare_source_video(sources[0], temp, source_qc)
            reference_source = sources[1]
            if Path(reference_source).suffix.lower() in VIDEO_EXTENSIONS:
                reference_source = extract_reference_frame(reference_source, temp, 1)
            comfy_sources = [normalized_source, reference_source]
            uploaded = []
            for index, source in enumerate(comfy_sources):
                uploaded.append(upload_to_comfy(config["comfy_url"], source, f"{job_id}-{index}{Path(source).suffix}", subfolder))
            graph = bind_workflow(
                config["workflow"], config["bindings"], uploaded, payload["request"],
                int(uuid.uuid4().int % (2**31)), width=frame_plan["output_width"],
                height=frame_plan["output_height"], frames=frame_plan["frames"],
            )
            prompt_response = requests.post(config["comfy_url"] + "/prompt",
                json={"prompt": graph, "client_id": job_id}, timeout=60)
            if not prompt_response.ok:
                raise RuntimeError(f"ComfyUI prompt submission failed with HTTP {prompt_response.status_code}: {prompt_response.text[:300]}")
            prompt_id = str(prompt_response.json().get("prompt_id") or "")
            if not prompt_id:
                raise RuntimeError("ComfyUI returned no prompt_id")
            deadline = time.time() + int(os.getenv("GENJUTSU_JOB_TIMEOUT_SECONDS", "7200"))
            history_entry = None
            while time.time() < deadline:
                history_response = requests.get(config["comfy_url"] + "/history/" + prompt_id, timeout=30)
                history_response.raise_for_status()
                history = history_response.json()
                history_entry = history.get(prompt_id)
                if history_entry and history_entry.get("outputs"):
                    break
                status = (history_entry or {}).get("status", {})
                if status.get("status_str") == "error" or status.get("completed") is True and not (history_entry or {}).get("outputs"):
                    raise RuntimeError("ComfyUI workflow failed: " + json.dumps(status.get("messages", []))[:500])
                time.sleep(3)
            else:
                raise RuntimeError("Genjutsu ComfyUI job exceeded its configured timeout")
            outputs = history_entry.get("outputs", {})
            output_ids = [str(value) for value in config["bindings"].get("output_node_ids", [])]
            candidates = []
            for node_id in output_ids:
                node_output = outputs.get(node_id, {})
                for key in ("videos", "gifs"):
                    for candidate in node_output.get(key, []) if isinstance(node_output.get(key), list) else []:
                        if Path(str(candidate.get("filename") or "")).suffix.lower() in {".mp4", ".mov", ".webm", ".gif"}:
                            candidates.append(candidate)
            if not candidates:
                raise RuntimeError("Configured output nodes did not return a video artifact")
            output_item = candidates[0]
            local_output = resolve_comfy_output_path(config["comfy_output_dir"], output_item)
            if not local_output.is_file():
                raise RuntimeError("ComfyUI output directory must be shared with the bridge for secure post-job cleanup")
            params = urlencode({"filename": output_item["filename"], "subfolder": output_item.get("subfolder", ""), "type": "output"})
            view = requests.get(config["comfy_url"] + "/view?" + params, stream=True, timeout=(20, 300), allow_redirects=False)
            if not view.ok:
                raise RuntimeError(f"Could not retrieve ComfyUI output (HTTP {view.status_code})")
            generated = os.path.join(temp, "generated-source" + Path(output_item["filename"]).suffix.lower())
            size = 0
            with open(generated, "wb") as target:
                for chunk in view.iter_content(1024 * 1024):
                    if chunk:
                        size += len(chunk)
                        if size > MAX_OUTPUT_BYTES:
                            raise RuntimeError("Generated output exceeded the 100 MB cap")
                        target.write(chunk)
            if size <= 0:
                raise RuntimeError("ComfyUI output file is empty")
            generated_qc = ffprobe(generated)
            if generated_qc["width"] < frame_plan["output_width"] or generated_qc["height"] < frame_plan["output_height"]:
                raise RuntimeError(f"QC failed: model generated only {generated_qc['width']}x{generated_qc['height']}; native 1080p generation is required, no fake upscaling is allowed")
            final = os.path.join(temp, "final.mp4")
            source_audio = should_keep_source_audio(payload.get("request", ""), source_qc["has_audio"] )
            crop_filter = "crop=1920:1080" if frame_plan["output_width"] > frame_plan["output_height"] else "crop=1080:1920"
            if source_audio:
                command = [os.getenv("FFMPEG_BINARY", "ffmpeg"), "-hide_banner", "-loglevel", "error", "-y",
                           "-i", generated, "-i", sources[0], "-map", "0:v:0", "-map", "1:a:0?",
                           "-vf", crop_filter, "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
                           "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", final]
            else:
                command = [os.getenv("FFMPEG_BINARY", "ffmpeg"), "-hide_banner", "-loglevel", "error", "-y",
                           "-i", generated, "-map", "0:v:0", "-vf", crop_filter, "-c:v", "libx264", "-preset", "medium",
                           "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", final]
            subprocess.run(command, capture_output=True, text=True, timeout=1800, check=True)
            qc = ffprobe(final)
            if source_audio and not qc["has_audio"]:
                raise RuntimeError("QC failed: original source audio was present but the final MP4 has no audio stream")
            min_edge = min(qc["width"], qc["height"])
            if min_edge < int(os.getenv("GENJUTSU_MIN_SHORT_EDGE", "1080")) or max(qc["width"], qc["height"]) < int(os.getenv("GENJUTSU_MIN_LONG_EDGE", "1440")):
                raise RuntimeError(f"QC failed: output resolution {qc['width']}x{qc['height']} is below the configured 1080p-quality floor")
            coverage = qc["duration_seconds"] / max(source_qc["duration_seconds"], 0.001)
            preview_mode = str(payload.get("request", "")).strip().lower().startswith("[preview-only]")
            min_coverage = float(os.getenv("GENJUTSU_MIN_COVERAGE_RATIO", "0.9"))
            if coverage < min_coverage and not preview_mode:
                raise RuntimeError(f"QC failed: output covers only {coverage:.0%} of the source clip; request an explicitly labeled preview or use a workflow that renders the full source")
            final_size = os.path.getsize(final)
            digest = hashlib.sha256(Path(final).read_bytes()).hexdigest()
            artifact = upload_output_to_autopolis(final, task_id, company_id, job_id)
            visual_recast_ready = coverage >= min_coverage and min_edge >= 1080 and max(qc["width"], qc["height"]) >= 1440
            silent_deliverable = "[silent-deliverable]" in str(payload.get("request", "")).lower()
            audio_completed = source_audio or silent_deliverable
            receipt = {
                "verified": True, "sha256": digest, "size_bytes": final_size, "ffprobe": qc,
                "workflow_sha256": hashlib.sha256(Path(config["workflow_path"]).read_bytes()).hexdigest(),
                "comfy_prompt_id": prompt_id, "tool_version": "autopolis-genjutsu-bridge/0.1",
                "audio_policy": "original source audio restored only with explicit [KEEP-SOURCE-AUDIO] owner instruction" if source_audio else "source audio omitted by default; licensed SFX/voice finishing remains required",
                "source_duration_seconds": source_qc["duration_seconds"],
                "render_frame_plan": frame_plan,
                "native_generation_resolution": {"width": generated_qc["width"], "height": generated_qc["height"]},
                "coverage_ratio": round(coverage, 3),
                "visual_recast_ready": visual_recast_ready,
                "audio_completed": audio_completed,
                "production_ready": is_production_ready(visual_recast_ready, audio_completed),
                "preview_only": preview_mode,
            }
            return {"artifact": artifact, "receipt": receipt, "qc_report": qc}
    finally:
        cleanup_comfy_job_files(config, subfolder, output_item)


def process_next_job() -> bool:
    now = int(time.time())
    with sqlite3.connect(DB_PATH) as db:
        db.row_factory = sqlite3.Row
        row = db.execute("select job_id,payload from media_jobs where status='queued' order by created_at limit 1").fetchone()
        if not row:
            return False
        job_id = row["job_id"]
        changed = db.execute("update media_jobs set status='running',updated_at=? where job_id=? and status='queued'", (now,job_id)).rowcount
        if not changed:
            return True
    try:
        result = execute_genjutsu(job_id, json.loads(row["payload"]))
        if isinstance(result.get("artifact"), dict):
            result["artifact"].pop("signed_url", None)
        with sqlite3.connect(DB_PATH) as db:
            db.execute("update media_jobs set status='succeeded',result=?,error=null,updated_at=? where job_id=?",
                       (json.dumps(result),int(time.time()),job_id))
    except Exception as exc:
        with sqlite3.connect(DB_PATH) as db:
            db.execute("update media_jobs set status='failed',error=?,updated_at=? where job_id=?",
                       (str(exc)[:1200],int(time.time()),job_id))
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


app = FastAPI(title="Autopolis Genjutsu Media Worker", version="0.1.0", lifespan=lifespan,
              docs_url=None, redoc_url=None, openapi_url=None)


@app.get("/health")
def health():
    return {"ok": True, "service": "autopolis-genjutsu-media-worker"}


@app.get("/v1/capabilities")
def capabilities(authorization: str | None = Header(default=None)):
    if not authorized(authorization):
        raise HTTPException(status_code=401, detail="Media worker token required")
    config = worker_config()
    if not config["configured"]:
        return {"worker": "autopolis-genjutsu-media-worker", "features": [], "status": "not_configured"}
    readiness = check_comfy_ready(config)
    if not readiness["online"]:
        return {"worker": "autopolis-genjutsu-media-worker", "features": [], "status": "comfyui_unavailable"}
    if readiness["missing_nodes"]:
        return {"worker": "autopolis-genjutsu-media-worker", "features": [], "status": "missing_custom_nodes",
                "missing_nodes": readiness["missing_nodes"][:20]}
    if readiness["missing_models"]:
        return {"worker": "autopolis-genjutsu-media-worker", "features": [], "status": "missing_models",
                "missing_models": readiness["missing_models"][:20]}
    return {
        "worker": "autopolis-genjutsu-media-worker", "features": ["genjutsu"], "status": "online",
        "versions": {"bridge": "0.1.0", "comfyui": "connected"},
        "media_contract": {
            "max_reference_inputs": len(config["bindings"].get("reference_images", [])),
            "max_source_seconds": float(os.getenv("GENJUTSU_MAX_SOURCE_SECONDS", "4.8")),
            "max_reference_seconds": float(os.getenv("GENJUTSU_MAX_REFERENCE_SECONDS", "15")),
            "max_frames": 77, "native_1080p_required": True,
            "source_audio_default": "omit",
        },
    }


@app.post("/v1/jobs", status_code=202)
def create_job(body: MediaJobRequest, authorization: str | None = Header(default=None)):
    if not authorized(authorization):
        raise HTTPException(status_code=401, detail="Media worker token required")
    config = worker_config()
    if not config["configured"]:
        raise HTTPException(status_code=503, detail="Genjutsu ComfyUI workflow is not configured")
    readiness = check_comfy_ready(config)
    if not readiness["online"] or readiness["missing_nodes"] or readiness["missing_models"]:
        raise HTTPException(status_code=503, detail="Genjutsu workflow/model readiness failed: " + json.dumps(readiness)[:1000])
    try:
        validate_media_paths(body.task_id, body.company_id, body.input_paths)
        validate_bindings(config["bindings"], config["workflow"], len(body.input_paths) - 1)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    payload = body.model_dump(mode="json")
    job_id, status = enqueue_job(payload)
    return {"job_id": job_id, "status": status}


def refresh_artifact_url(job: dict, result: dict) -> dict:
    artifact = result.get("artifact") if isinstance(result, dict) else None
    if not isinstance(artifact, dict) or not artifact.get("path"):
        return result
    base = os.getenv("AUTOPOLIS_PUBLIC_URL", "").rstrip("/")
    token = os.getenv("MEDIA_TOOL_WORKER_TOKEN", "").strip()
    if not base or not token:
        return result
    body = {
        "action": "download_url", "task_id": job["task_id"], "company_id": job["company_id"],
        "job_id": job["job_id"], "path": artifact["path"],
        "size_bytes": artifact.get("size_bytes"), "sha256": artifact.get("sha256"),
    }
    try:
        response = requests.post(base + "/api/company-media-output",
            headers={"authorization": "Bearer " + token, "content-type": "application/json"},
            json=body, timeout=30)
        if response.ok:
            fresh = response.json()
            artifact.update({"signed_url": fresh.get("signed_url"), "size_bytes": fresh.get("size_bytes"),
                            "sha256": fresh.get("sha256")})
    except Exception:
        pass
    return result


@app.get("/v1/jobs/{job_id}")
def read_job(job_id: str, authorization: str | None = Header(default=None)):
    if not authorized(authorization):
        raise HTTPException(status_code=401, detail="Media worker token required")
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,160}", job_id):
        raise HTTPException(status_code=400, detail="Invalid job_id")
    job = get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    result = json.loads(job["result"]) if job["result"] else None
    artifacts = []
    receipt = None
    if result:
        receipt = result.get("receipt")
        artifact = result.get("artifact")
        if artifact:
            artifacts = [{"path": artifact.get("path"), "url": artifact.get("signed_url"),
                          "sha256": artifact.get("sha256"), "size_bytes": artifact.get("size_bytes")}]
    return {"job_id": job_id, "task_id": job["task_id"], "company_id": job["company_id"],
            "action": job["action"], "status": job["status"], "result": result,
            "artifacts": artifacts, "receipt": receipt, "error": job["error"]}
