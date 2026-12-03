import tempfile
import wave
from pathlib import Path

import numpy as np
import pytest

from profile_audio import generate_profile_music_bed


@pytest.mark.parametrize("profile", [
    "anime-cinematic-scenic",
    "epic-creature-scale",
    "game-feel-car-speed-edit",
    "vfx-trick",
])
def test_profile_music_is_non_silent_and_has_expected_duration(profile):
    with tempfile.TemporaryDirectory() as temp:
        target = Path(temp) / "bed.wav"
        result = generate_profile_music_bed(str(target), 3.0, profile)
        with wave.open(str(target), "rb") as audio:
            assert audio.getframerate() == 24000
            assert audio.getnchannels() == 1
            samples = np.frombuffer(audio.readframes(audio.getnframes()), dtype=np.int16)
        assert result["kind"] == "procedural_synth_music"
        assert len(samples) == 3 * 24000
        assert np.max(np.abs(samples)) > 1000
        # Multiple energy windows ensure this is not a single flat tone/card-like bed.
        energies = [
            float(np.sqrt(np.mean(samples[start:start + 6000].astype(np.float32) ** 2)))
            for start in range(0, len(samples), 6000)
        ]
        assert max(energies) - min(energies) > 10


def test_profile_music_routes_are_audibly_distinct():
    outputs = []
    with tempfile.TemporaryDirectory() as temp:
        for profile in ["anime-cinematic-scenic", "game-feel-car-speed-edit"]:
            target = Path(temp) / (profile + ".wav")
            generate_profile_music_bed(str(target), 2.0, profile)
            with wave.open(str(target), "rb") as audio:
                outputs.append(audio.readframes(audio.getnframes()))
    assert outputs[0] != outputs[1]


def test_unknown_music_profile_fails_closed():
    with tempfile.TemporaryDirectory() as temp:
        with pytest.raises(ValueError, match="No original music score"):
            generate_profile_music_bed(str(Path(temp) / "bed.wav"), 2.0, "unknown-profile")


def test_music_duration_outside_bounds_fails_closed():
    with tempfile.TemporaryDirectory() as temp:
        with pytest.raises(ValueError, match="between 1 and 90"):
            generate_profile_music_bed(str(Path(temp) / "bed.wav"), 0.5, "vfx-trick")
