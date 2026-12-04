"""Deterministic procedural SFX generator using Python stdlib math/wave only.

Generates short WAV sound effects for UI/audio feedback without external
audio libraries, paid APIs, copyrighted samples, or external model calls.

All synthesis is deterministic: the same (sfx_type, duration, sample_rate,
volume) always produces identical WAV bytes, which makes the output easy to
test, cache, and version.
"""

import io
import math
import struct
import wave

SUPPORTED_SFX = ("click", "confirm", "error", "whoosh", "impact", "riser", "ambient")

DEFAULT_SAMPLE_RATE = 22050
DEFAULT_DURATION = 1.0
DEFAULT_VOLUME = 0.5


def _to_wav_bytes(samples, sample_rate):
    """Pack mono float samples in [-1, 1] into 16-bit PCM WAV bytes."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(int(sample_rate))
        frames = b"".join(
            struct.pack(
                "<h",
                max(-32768, min(32767, int(s * 32767))),
            )
            for s in samples
        )
        w.writeframes(frames)
    return buf.getvalue()


def _lcg_noise(n, seed=12345):
    """Deterministic pseudo-random noise in [-1, 1] via a linear congruential generator.

    Fully reproducible for a fixed seed and length; no external RNG required.
    """
    state = seed & 0x7FFFFFFF
    out = [0.0] * n
    for i in range(n):
        state = (state * 1103515245 + 12345) & 0x7FFFFFFF
        out[i] = (state / float(0x7FFFFFFF)) * 2.0 - 1.0
    return out


def generate_sfx(sfx_type, duration=DEFAULT_DURATION, sample_rate=DEFAULT_SAMPLE_RATE, volume=DEFAULT_VOLUME):
    """Generate a WAV sound effect.

    Parameters
    ----------
    sfx_type : str
        One of: click, confirm, error, whoosh, impact, riser, ambient.
    duration : float
        Duration in seconds. Must be > 0.
    sample_rate : int
        Samples per second. Must be > 0.
    volume : float
        Gain applied to the rendered signal. Must be in [0.0, 1.0].

    Returns
    -------
    bytes
        WAV file bytes (16-bit PCM mono).

    Raises
    ------
    ValueError
        If sfx_type is unknown or any numeric input is out of range.
    """
    if sfx_type not in SUPPORTED_SFX:
        raise ValueError(
            f"Unknown sfx_type {sfx_type!r}; supported: {SUPPORTED_SFX}"
        )
    if not isinstance(duration, (int, float)) or isinstance(duration, bool) or duration <= 0:
        raise ValueError("duration must be a positive number")
    if not isinstance(sample_rate, int) or isinstance(sample_rate, bool) or sample_rate <= 0:
        raise ValueError("sample_rate must be a positive integer")
    if not isinstance(volume, (int, float)) or isinstance(volume, bool) or not (0.0 <= volume <= 1.0):
        raise ValueError("volume must be between 0 and 1")

    n = max(1, int(duration * sample_rate))
    samples = _render(sfx_type, n, sample_rate)
    samples = [max(-1.0, min(1.0, s * volume)) for s in samples]
    return _to_wav_bytes(samples, sample_rate)


def _render(sfx_type, n, sr):
    if sfx_type == "click":
        return _click(n, sr)
    if sfx_type == "confirm":
        return _confirm(n, sr)
    if sfx_type == "error":
        return _error(n, sr)
    if sfx_type == "whoosh":
        return _whoosh(n, sr)
    if sfx_type == "impact":
        return _impact(n, sr)
    if sfx_type == "riser":
        return _riser(n, sr)
    if sfx_type == "ambient":
        return _ambient(n, sr)
    raise ValueError(f"Unknown sfx_type: {sfx_type!r}")


def _click(n, sr):
    """Short decaying click: 1 kHz sine burst with fast exponential decay."""
    samples = [0.0] * n
    for i in range(n):
        t = i / sr
        env = math.exp(-t * 30.0)
        samples[i] = math.sin(2.0 * math.pi * 1000.0 * t) * env
    return samples


def _confirm(n, sr):
    """Two ascending pleasant confirmation tones (660 Hz then 880 Hz)."""
    samples = [0.0] * n
    for i in range(n):
        t = i / sr
        if t < 0.4:
            f, env = 660.0, math.exp(-t * 8.0)
        elif t < 0.8:
            f, env = 880.0, math.exp(-(t - 0.4) * 8.0)
        else:
            f, env = 0.0, 0.0
        samples[i] = math.sin(2.0 * math.pi * f * t) * env
    return samples


def _error(n, sr):
    """Harsh descending buzz with a second harmonic for bite."""
    samples = [0.0] * n
    for i in range(n):
        t = i / sr
        f = max(120.0, 400.0 - t * 300.0)
        env = math.exp(-t * 4.0)
        s = math.sin(2.0 * math.pi * f * t) + 0.5 * math.sin(2.0 * math.pi * f * 2.0 * t)
        samples[i] = s * env * 0.7
    return samples


def _whoosh(n, sr):
    """Filtered noise sweep: broadband noise modulated by a sweeping carrier."""
    noise = _lcg_noise(n)
    total = max(1, n / sr)
    samples = [0.0] * n
    for i in range(n):
        t = i / sr
        sweep = 200.0 + 1800.0 * (0.5 - 0.5 * math.cos(2.0 * math.pi * t / total))
        carrier = math.sin(2.0 * math.pi * sweep * t)
        env = math.exp(-((t - 0.3) ** 2) / 0.04)
        samples[i] = noise[i] * carrier * env * 0.5
    return samples


def _impact(n, sr):
    """Low thud: low-frequency sine burst plus noise, fast decay."""
    noise = _lcg_noise(n)
    samples = [0.0] * n
    for i in range(n):
        t = i / sr
        env = math.exp(-t * 15.0)
        s = math.sin(2.0 * math.pi * 80.0 * t) * 0.7 + noise[i] * 0.3
        samples[i] = s * env
    return samples


def _riser(n, sr):
    """Rising pitch tone from 220 Hz to 880 Hz over the duration."""
    samples = [0.0] * n
    total = max(1, n / sr)
    for i in range(n):
        t = i / sr
        f = 220.0 + (880.0 - 220.0) * (t / total)
        env = 1.0 - math.exp(-t * 3.0)
        samples[i] = math.sin(2.0 * math.pi * f * t) * env * 0.6
    return samples


def _ambient(n, sr):
    """Soft ambient bed: low sine pair with slow amplitude modulation."""
    samples = [0.0] * n
    for i in range(n):
        t = i / sr
        s = math.sin(2.0 * math.pi * 110.0 * t) * 0.4 + math.sin(2.0 * math.pi * 165.0 * t) * 0.3
        mod = 0.5 + 0.5 * math.sin(2.0 * math.pi * 0.5 * t)
        samples[i] = s * mod * 0.3
    return samples
