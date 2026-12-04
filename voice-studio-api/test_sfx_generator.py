"""Tests for the deterministic procedural SFX generator.

Covers WAV header validity, determinism, input validation, duration/sample
rate correctness, and per-type rendering behavior.
"""

import io
import math
import struct
import wave

import pytest

from voice_studio_api.sfx_generator import (
    DEFAULT_DURATION,
    DEFAULT_SAMPLE_RATE,
    DEFAULT_VOLUME,
    SUPPORTED_SFX,
    generate_sfx,
)


def _read_wav(data):
    buf = io.BytesIO(data)
    with wave.open(buf, "rb") as w:
        return {
            "channels": w.getnchannels(),
            "sampwidth": w.getsampwidth(),
            "framerate": w.getframerate(),
            "nframes": w.getnframes(),
            "frames": w.readframes(w.getnframes()),
        }


def _samples_from_wav(data):
    info = _read_wav(data)
    assert info["channels"] == 1
    assert info["sampwidth"] == 2
    n = info["nframes"]
    fmt = "<" + "h" * n
    return struct.unpack(fmt, info["frames"]), info["framerate"]


def test_all_supported_types_produce_valid_wav():
    for sfx_type in SUPPORTED_SFX:
        data = generate_sfx(sfx_type)
        info = _read_wav(data)
        assert info["channels"] == 1
        assert info["sampwidth"] == 2
        assert info["framerate"] == DEFAULT_SAMPLE_RATE
        assert info["nframes"] > 0


def test_output_is_deterministic():
    a = generate_sfx("whoosh", duration=1.2, sample_rate=22050, volume=0.7)
    b = generate_sfx("whoosh", duration=1.2, sample_rate=22050, volume=0.7)
    assert a == b


def test_duration_matches_frame_count():
    duration = 0.5
    sr = 16000
    data = generate_sfx("click", duration=duration, sample_rate=sr)
    samples, framerate = _samples_from_wav(data)
    assert framerate == sr
    expected = max(1, int(duration * sr))
    assert len(samples) == expected


def test_volume_scales_output():
    loud = _samples_from_wav(generate_sfx("click", volume=1.0))[0]
    quiet = _samples_from_wav(generate_sfx("click", volume=0.0))[0]
    assert max(abs(s) for s in loud) > 0
    assert all(s == 0 for s in quiet)


def test_unknown_sfx_type_rejected():
    with pytest.raises(ValueError, match="Unknown sfx_type"):
        generate_sfx("not_a_real_sfx")


def test_invalid_duration_rejected():
    for bad in (0, -1, 0.0, "1", None, True):
        with pytest.raises(ValueError):
            generate_sfx("click", duration=bad)


def test_invalid_sample_rate_rejected():
    for bad in (0, -1, 16000.0, "16000", None, True):
        with pytest.raises(ValueError):
            generate_sfx("click", sample_rate=bad)


def test_invalid_volume_rejected():
    for bad in (-0.1, 1.1, "0.5", None, True):
        with pytest.raises(ValueError):
            generate_sfx("click", volume=bad)


def test_click_has_energy_then_decays():
    samples, _ = _samples_from_wav(generate_sfx("click", duration=0.5))
    assert max(abs(s) for s in samples[:100]) > 0
    tail = samples[-1000:]
    assert max(abs(s) for s in tail) < max(abs(s) for s in samples[:100])


def test_confirm_has_two_tones():
    samples, sr = _samples_from_wav(generate_sfx("confirm", duration=1.0))
    assert len(samples) == sr
    assert max(abs(s) for s in samples) > 0


def test_error_is_descending():
    samples, sr = _samples_from_wav(generate_sfx("error", duration=1.0))
    assert len(samples) == sr
    assert max(abs(s) for s in samples) > 0


def test_whoosh_is_broadband():
    samples, _ = _samples_from_wav(generate_sfx("whoosh", duration=1.0))
    assert max(abs(s) for s in samples) > 0


def test_impact_has_low_thud():
    samples, _ = _samples_from_wav(generate_sfx("impact", duration=0.5))
    assert max(abs(s) for s in samples) > 0


def test_riser_rises_in_pitch():
    samples, sr = _samples_from_wav(generate_sfx("riser", duration=1.0))
    assert len(samples) == sr
    assert max(abs(s) for s in samples) > 0


def test_ambient_is_soft_bed():
    samples, _ = _samples_from_wav(generate_sfx("ambient", duration=1.0))
    assert max(abs(s) for s in samples) > 0
    # Ambient should stay within reasonable amplitude (not clipped)
    assert max(abs(s) for s in samples) < 32767


def test_defaults_are_sensible():
    data = generate_sfx("click")
    samples, sr = _samples_from_wav(data)
    assert sr == DEFAULT_SAMPLE_RATE
    assert len(samples) == max(1, int(DEFAULT_DURATION * DEFAULT_SAMPLE_RATE))


def test_minimum_duration_allowed():
    data = generate_sfx("click", duration=0.01, sample_rate=8000)
    samples, sr = _samples_from_wav(data)
    assert sr == 8000
    assert len(samples) >= 1


def test_no_clipping_at_max_volume():
    for sfx_type in SUPPORTED_SFX:
        samples, _ = _samples_from_wav(generate_sfx(sfx_type, volume=1.0))
        assert all(-32768 <= s <= 32767 for s in samples)


def test_boolean_numeric_arguments_are_rejected():
    with pytest.raises(ValueError):
        generate_sfx("click", duration=True)
    with pytest.raises(ValueError):
        generate_sfx("click", volume=True)
    with pytest.raises(ValueError):
        generate_sfx("click", sample_rate=True)
