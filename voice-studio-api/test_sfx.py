import io
import wave

import pytest

from app import synthesize_sfx


@pytest.mark.parametrize("preset", ["ui_click", "confirm", "error", "whoosh", "impact", "riser", "ambient"])
def test_sfx_presets_return_valid_pcm_wav(preset):
    audio = synthesize_sfx(preset, 0.2, seed=23)
    with wave.open(io.BytesIO(audio), "rb") as wav:
        assert wav.getnchannels() == 1
        assert wav.getsampwidth() == 2
        assert wav.getframerate() == 44100
        assert wav.getnframes() == 8820
        assert wav.readframes(1)


def test_sfx_is_deterministic_for_same_preset_and_seed():
    assert synthesize_sfx("whoosh", 0.15, seed=99) == synthesize_sfx("whoosh", 0.15, seed=99)


def test_sfx_rejects_unknown_preset_and_unsafe_duration():
    with pytest.raises(ValueError, match="unsupported"):
        synthesize_sfx("arbitrary_shell", 0.5)
    with pytest.raises(ValueError, match="between"):
        synthesize_sfx("impact", 9.0)
