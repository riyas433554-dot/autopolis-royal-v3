import main


def test_private_test_render_is_pinned_to_motion_graphics(monkeypatch):
    monkeypatch.setenv("VIDEO_RENDER_PROVIDER", "hf_zerogpu")
    assert main._render_provider_for_payload({"private_test": True}) == "motion_graphics"


def test_private_test_cannot_override_to_hf_provider():
    import pytest
    with pytest.raises(RuntimeError, match="restricted to motion_graphics"):
        main._render_provider_for_payload({"private_test": True, "render_provider": "hf_zerogpu"})
