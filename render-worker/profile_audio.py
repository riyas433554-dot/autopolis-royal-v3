"""Procedural original music bed for no-dialogue content profiles.

This is a simple synthesized backing track, not a licensed song or a finished score.
"""
import math
import wave

import numpy as np

SAMPLE_RATE = 24000
PROFILE_SCORES = {
    "anime-cinematic-scenic": {"root": 220.0, "bpm": 78, "chords": [0, 7, 9, 5], "mood": "major"},
    "epic-creature-scale": {"root": 110.0, "bpm": 66, "chords": [0, 5, 3, 7], "mood": "minor"},
    "game-feel-car-speed-edit": {"root": 196.0, "bpm": 122, "chords": [0, 9, 5, 7], "mood": "minor"},
    "vfx-trick": {"root": 174.0, "bpm": 100, "chords": [0, 7, 3, 10], "mood": "minor"},
}


def generate_profile_music_bed(target, duration, profile):
    """Render a deterministic, profile-specific chord/arp/bass/percussion WAV."""
    score = PROFILE_SCORES.get(profile)
    if not score:
        raise ValueError("No original music score defined for profile: " + str(profile))
    duration = float(duration)
    if not math.isfinite(duration) or duration < 1 or duration > 90:
        raise ValueError("Music-bed duration must be between 1 and 90 seconds")

    count = int(round(duration * SAMPLE_RATE))
    t = np.arange(count, dtype=np.float32) / SAMPLE_RATE
    beat = 60.0 / score["bpm"]
    bar = beat * 4
    bar_index = np.floor(t / bar).astype(np.int32)
    chord_offsets = np.asarray(score["chords"], dtype=np.int32)
    semitone = chord_offsets[np.mod(bar_index, len(chord_offsets))]
    root = score["root"] * np.power(2.0, semitone.astype(np.float32) / 12.0)
    third = 3 if score["mood"] == "minor" else 4
    chord_freqs = np.stack([
        root,
        root * (2.0 ** (third / 12.0)),
        root * (2.0 ** (7.0 / 12.0)),
    ], axis=0)

    # Warm sustained chord pad with gentle attack/release per bar.
    bar_phase = np.mod(t, bar)
    attack = np.clip(bar_phase / 0.45, 0.0, 1.0)
    release = np.clip((bar - bar_phase) / 0.35, 0.0, 1.0)
    pad_env = np.minimum(attack, release)
    pad = np.zeros(count, dtype=np.float32)
    for voice, frequencies in enumerate(chord_freqs):
        phase = 2.0 * np.pi * np.cumsum(frequencies) / SAMPLE_RATE
        pad += np.sin(phase).astype(np.float32) * (0.13 / (voice + 1))
        pad += np.sin(phase * 2.0).astype(np.float32) * (0.025 / (voice + 1))
    pad *= pad_env

    # Eighth-note arpeggio gives each profile a distinct, moving pulse.
    step = beat / 2.0
    step_index = np.floor(t / step).astype(np.int32)
    within_step = np.mod(t, step)
    arp_note = np.mod(step_index, 3)
    arp_freq = chord_freqs[arp_note, np.arange(count)]
    arp_env = np.exp(-within_step * 7.5).astype(np.float32) * np.clip(within_step / 0.025, 0, 1)
    arp = np.sin(2.0 * np.pi * np.cumsum(arp_freq) / SAMPLE_RATE).astype(np.float32) * arp_env * 0.12

    # Bass plucks on beats 1 and 3, with a soft low kick on each bar.
    beat_index = np.floor(t / beat).astype(np.int32)
    beat_phase = np.mod(t, beat)
    bass_gate = (np.mod(beat_index, 2) == 0).astype(np.float32)
    bass_env = np.exp(-beat_phase * 5.0).astype(np.float32) * bass_gate
    bass = np.sin(2.0 * np.pi * np.cumsum(root * 0.5) / SAMPLE_RATE).astype(np.float32) * bass_env * 0.16
    kick_env = np.exp(-beat_phase * 18.0).astype(np.float32) * (np.mod(beat_index, 4) == 0)
    kick_freq = 48.0 + 30.0 * np.exp(-beat_phase * 20.0)
    kick = np.sin(2.0 * np.pi * np.cumsum(kick_freq) / SAMPLE_RATE).astype(np.float32) * kick_env * 0.18

    # Soft deterministic noise taps on beats 2 and 4; no external samples.
    rng = np.random.default_rng(sum(ord(char) for char in profile))
    noise = rng.normal(0.0, 1.0, count).astype(np.float32)
    snare_gate = (np.mod(beat_index, 4) == 1) | (np.mod(beat_index, 4) == 3)
    snare = noise * np.exp(-beat_phase * 30.0).astype(np.float32) * snare_gate * 0.025

    mix = pad * 0.52 + arp + bass + kick + snare
    fade_in = np.clip(t / 0.5, 0.0, 1.0)
    fade_out = np.clip((duration - t) / 0.8, 0.0, 1.0)
    mix *= np.minimum(fade_in, fade_out)
    peak = float(np.max(np.abs(mix))) if mix.size else 0.0
    if peak < 1e-5:
        raise RuntimeError("Procedural music bed was silent")
    mix = np.clip(mix / max(1.0, peak / 0.85), -1.0, 1.0)
    pcm = (mix * 32767.0).astype(np.int16)

    with wave.open(str(target), "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(SAMPLE_RATE)
        output.writeframes(pcm.tobytes())
    if not target or not __import__("os").path.isfile(target) or __import__("os").path.getsize(target) <= 44:
        raise RuntimeError("Procedural music bed output was empty")
    return {"sample_rate": SAMPLE_RATE, "duration_seconds": duration, "profile": profile, "kind": "procedural_synth_music"}
