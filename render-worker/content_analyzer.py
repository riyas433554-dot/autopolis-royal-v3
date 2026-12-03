"""Fail-closed media measurements for the Autopolis content gate.

This module measures the rendered file. Semantic hook, caption, rights and originality
claims must be supplied by a separate review/declaration and are never guessed here.
"""
import json
import math
import re
import subprocess
from pathlib import Path

import numpy as np

ANALYZER_VERSION = "ffmpeg-numpy-content-analyzer-1.1-motion-bar"


def _run(command, timeout=180):
    result = subprocess.run(command, capture_output=True, text=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError("media analyzer command failed: " + result.stderr[-500:])
    return result.stdout


def _probe(path):
    data = json.loads(_run([
        "ffprobe", "-v", "error", "-show_entries",
        "format=duration,size:stream=codec_type,width,height,sample_rate",
        "-of", "json", str(path),
    ]))
    video = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    audio = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    if not video:
        raise RuntimeError("content analyzer: no video stream")
    duration = float(data.get("format", {}).get("duration") or 0)
    if duration <= 0:
        raise RuntimeError("content analyzer: invalid duration")
    return duration, int(video.get("width") or 0), int(video.get("height") or 0), bool(audio)


def _read_sampled_rgb(path):
    # 2 fps, low-res analysis keeps CPU/RAM bounded and is not used as output media.
    raw = subprocess.run([
        "ffmpeg", "-v", "error", "-i", str(path), "-vf",
        "fps=2,scale=64:112:flags=area", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
    ], capture_output=True, timeout=240, check=True).stdout
    frame_bytes = 64 * 112 * 3
    return [np.frombuffer(raw[i:i + frame_bytes], dtype=np.uint8).reshape(112, 64, 3)
            for i in range(0, len(raw) - frame_bytes + 1, frame_bytes)]


def _histogram(frame):
    hist = []
    for channel in range(3):
        bins, _ = np.histogram(frame[:, :, channel], bins=8, range=(0, 256))
        hist.extend((bins / max(1, bins.sum()) / 3.0).tolist())
    return np.asarray(hist, dtype=np.float32)


def _hist_distance(left, right):
    # Bhattacharyya distance for normalized nonnegative histograms.
    coefficient = float(np.sqrt(np.maximum(left, 0) * np.maximum(right, 0)).sum())
    return math.sqrt(max(0.0, 1.0 - min(1.0, coefficient)))



def evaluate_motion_bar(scene_count, per_second_frame_diff, has_audio, profile_qc):
    """Fail closed on static slides and missing reviewed camera/parallax evidence."""
    reasons = []
    required_shots = 6
    motion_threshold = 0.01
    max_low_motion_ratio = 0.20
    values = [float(value) for value in (per_second_frame_diff or [])]
    if not values or any(not math.isfinite(value) or value < 0 for value in values):
        reasons.append("motion_bar_missing_per_second_metrics")
    if not isinstance(scene_count, (int, float)) or scene_count < required_shots:
        reasons.append("motion_bar_insufficient_shots")
    low = [value < motion_threshold for value in values]
    low_ratio = sum(low) / max(1, len(low))
    longest_low_run = run = 0
    for is_low in low:
        run = run + 1 if is_low else 0
        longest_low_run = max(longest_low_run, run)
    if low_ratio > max_low_motion_ratio or longest_low_run >= 2:
        reasons.append("motion_bar_static_slides")
    if has_audio is not True:
        reasons.append("motion_bar_audio_missing")
    qc = profile_qc if isinstance(profile_qc, dict) else {}
    if not isinstance(qc.get("distinctFramingCount"), (int, float)) or qc.get("distinctFramingCount", 0) < required_shots:
        reasons.append("motion_bar_framing_review_failed")
    if qc.get("cameraMoveVerified") is not True:
        reasons.append("motion_bar_camera_move_unverified")
    if qc.get("layeredParallaxVerified") is not True:
        reasons.append("motion_bar_parallax_unverified")
    if qc.get("captionsReadable") is not True:
        reasons.append("motion_bar_captions_unreadable")
    if qc.get("hookVisualAt2s") is not True:
        reasons.append("motion_bar_hook_missing")
    if qc.get("audioReviewed") is not True or qc.get("audioType") not in {"music", "sfx", "voice"}:
        reasons.append("motion_bar_audio_type_unreviewed")
    return {
        "passed": not reasons,
        "reasons": reasons,
        "shotCount": int(scene_count) if isinstance(scene_count, (int, float)) else 0,
        "requiredShotCount": required_shots,
        "perSecondFrameDiff": values,
        "motionThreshold": motion_threshold,
        "lowMotionSeconds": sum(low),
        "lowMotionRatio": round(low_ratio, 6),
        "longestLowMotionRunSeconds": longest_low_run,
    }


def analyze_frame_sequence(frames, sample_rate=2.0):
    """Pure metrics helper, exposed for unit tests."""
    if not frames:
        raise ValueError("at least one sampled frame is required")
    gray = [np.mean(frame.astype(np.float32), axis=2) for frame in frames]
    diffs = [float(np.abs(gray[i] - gray[i - 1]).mean() / 255.0) for i in range(1, len(gray))]
    motion = float(np.mean(diffs)) if diffs else 0.0
    per_second_buckets = {}
    for index, value in enumerate(diffs, start=1):
        second = max(0, int(math.ceil(index / float(sample_rate))) - 1)
        per_second_buckets.setdefault(second, []).append(value)
    per_second_frame_diff = [
        float(np.mean(per_second_buckets[second]))
        for second in sorted(per_second_buckets)
    ]
    low_motion_seconds = sum(value < 0.01 for value in per_second_frame_diff)
    low_motion_ratio = low_motion_seconds / max(1, len(per_second_frame_diff))
    black_pct = 100.0 * sum(float(frame.mean()) < 8.0 for frame in gray) / len(gray)
    frozen_threshold = 0.003
    run = 0
    max_run = 0
    for value in diffs:
        if value < frozen_threshold:
            run += 1
            max_run = max(max_run, run)
        else:
            run = 0
    max_frozen = max_run / sample_rate
    histograms = [_histogram(frame) for frame in frames]
    cuts = [i for i in range(1, len(histograms)) if _hist_distance(histograms[i - 1], histograms[i]) > 0.30]
    return {
        "motionScore": motion,
        "perSecondFrameDiff": per_second_frame_diff,
        "lowMotionSeconds": low_motion_seconds,
        "lowMotionRatio": round(low_motion_ratio, 6),
        "blackFramePct": black_pct,
        "maxFrozenSeconds": max_frozen,
        "sceneCount": len(cuts) + 1,
        "sceneCuts": cuts,
        "histograms": histograms,
    }


def _phash(frame):
    gray = np.mean(frame.astype(np.float32), axis=2)
    # Resize to 32x32 with deterministic nearest-neighbor sampling.
    ys = np.linspace(0, gray.shape[0] - 1, 32).astype(int)
    xs = np.linspace(0, gray.shape[1] - 1, 32).astype(int)
    gray = gray[np.ix_(ys, xs)]
    n = 32
    k = np.arange(n, dtype=np.float32)
    dct = np.cos((2 * k[:, None] + 1) * k[None, :] * math.pi / (2 * n)).astype(np.float32)
    dct[:, 0] *= math.sqrt(1 / n)
    dct[:, 1:] *= math.sqrt(2 / n)
    transformed = dct.T @ gray @ dct
    low = transformed[:8, :8].flatten()
    median = float(np.median(low[1:]))
    bits = low > median
    value = 0
    for bit in bits:
        value = (value << 1) | int(bit)
    return f"{value:016x}"


def _audio_metrics(path):
    vol = subprocess.run(
        ["ffmpeg", "-i", str(path), "-af", "volumedetect", "-f", "null", "-"],
        capture_output=True, text=True, timeout=180,
    )
    mean_match = re.search(r"mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB", vol.stderr)
    if not mean_match:
        return None, None
    rms_db = float(mean_match.group(1))
    loud = subprocess.run([
        "ffmpeg", "-i", str(path), "-af",
        "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-",
    ], capture_output=True, text=True, timeout=180)
    match = re.search(r'\{\s*\n\s*"input_i"[\s\S]*?\}', loud.stderr)
    lufs = None
    if match:
        try:
            lufs = float(json.loads(match.group(0)).get("input_i"))
        except (ValueError, TypeError, json.JSONDecodeError):
            lufs = None
    return rms_db, lufs


def analyze_video_content(path, payload):
    duration, width, height, has_audio = _probe(path)
    if not has_audio:
        raise RuntimeError("content analyzer: audio stream is missing")
    frames = _read_sampled_rgb(path)
    if len(frames) < 8:
        raise RuntimeError("content analyzer: fewer than 8 sampled frames")
    measured = analyze_frame_sequence(frames, sample_rate=2.0)
    key_indices = np.linspace(0, len(frames) - 1, 8).astype(int).tolist()
    keyframes = [frames[i] for i in key_indices]
    phashes = [_phash(frame) for frame in keyframes]
    histogram = np.mean([_histogram(frame) for frame in keyframes], axis=0).tolist()
    cuts = measured["sceneCuts"]
    intervals = [cuts[i + 1] - cuts[i] for i in range(len(cuts) - 1)]
    if cuts:
        intervals = [cuts[0], *intervals, len(frames) - cuts[-1]]
    else:
        intervals = [len(frames)]
    shot_bins = [0, 0, 0, 0, 0]
    for length in intervals:
        slot = min(4, max(0, int(length / max(1, len(frames)) * 5)))
        shot_bins[slot] += 1
    total = max(1, sum(shot_bins))
    shot_distribution = [value / total for value in shot_bins]

    # Text-only heuristic is intentionally conservative; semantic visual review is separate.
    text_only = 0
    for frame in keyframes:
        gray = np.mean(frame.astype(np.float32), axis=2)
        edges = np.abs(np.diff(gray, axis=0)).mean() + np.abs(np.diff(gray, axis=1)).mean()
        color_bins = len(np.unique((frame // 32).reshape(-1, 3), axis=0))
        if edges < 3.2 and color_bins < 36:
            text_only += 1
    text_only_pct = 100.0 * text_only / len(keyframes)
    audio_rms, lufs = _audio_metrics(path)
    profile_qc = {
        **(visual.get("profileQc") if isinstance(visual.get("profileQc"), dict) else {}),
        "reviewedBy": visual.get("profileQcReviewedBy"),
        "reviewedAt": visual.get("profileQcReviewedAt"),
    }
    motion_bar = evaluate_motion_bar(
        measured["sceneCount"], measured["perSecondFrameDiff"], has_audio, profile_qc
    )

    recipe = payload.get("content_recipe") if isinstance(payload.get("content_recipe"), dict) else {}
    compliance = payload.get("content_compliance") if isinstance(payload.get("content_compliance"), dict) else {}
    metadata = payload.get("content_metadata") if isinstance(payload.get("content_metadata"), dict) else {}
    visual = payload.get("content_visual_review") if isinstance(payload.get("content_visual_review"), dict) else {}
    captions = str(recipe.get("captions") if "captions" in recipe else (payload.get("script") or ""))
    captions_required = bool(captions.strip())
    return {
        "recipe": recipe,
        "agentId": str(recipe.get("agent_id") or ""),
        "modelRoute": str(recipe.get("model_route") or ""),
        "profileQc": profile_qc,
        "profile": str(recipe.get("profile") or payload.get("profile") or ""),
        "template": str(recipe.get("template") or ""),
        "seed": str(recipe.get("seed") or ""),
        "title": str(payload.get("title") or ""),
        "description": str(payload.get("description") or ""),
        "script": str(payload.get("script") or ""),
        "thumbnailPHash": phashes[0],
        "captions": captions,
        "keyframePHash": phashes[0],
        "keyframePHashes": phashes,
        "colorHistogram": histogram,
        "shotLengthDistribution": shot_distribution,
        "analysis": {
            "durationSeconds": duration,
            "sceneCount": measured["sceneCount"],
            "textOnlyFramePct": text_only_pct,
            "motionScore": measured["motionScore"],
            "perSecondFrameDiff": measured["perSecondFrameDiff"],
            "lowMotionSeconds": measured["lowMotionSeconds"],
            "lowMotionRatio": measured["lowMotionRatio"],
            "motionBar": motion_bar,
            "maxFrozenSeconds": measured["maxFrozenSeconds"],
            "blackFramePct": measured["blackFramePct"],
            "audioRmsDb": audio_rms,
            "loudnessLufs": lufs,
            "aspectRatio": width / height if height else 0,
            "hookVisualAt2s": visual.get("hookVisualAt2s") is True,
            "captionReadable": visual.get("captionReadable") is True if captions_required else True,
            "captionSafeArea": visual.get("captionSafeArea") is True if captions_required else True,
            "sampledFrames": 8,
            "analyzerVersion": ANALYZER_VERSION,
        },
        "compliance": {
            "realPersonLikeness": compliance.get("realPersonLikeness"),
            "copyrightedIp": compliance.get("copyrightedIp"),
            "musicRights": compliance.get("musicRights"),
            "realisticAi": compliance.get("realisticAi"),
            "aiDisclosurePresent": compliance.get("aiDisclosurePresent") is True,
        },
        "metadata": {
            "titleUnique": metadata.get("titleUnique") is True,
            "descriptionUnique": metadata.get("descriptionUnique") is True,
            "thumbnailUnique": metadata.get("thumbnailUnique") is True,
        },
    }
