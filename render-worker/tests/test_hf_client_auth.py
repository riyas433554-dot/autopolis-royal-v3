import main


def test_hf_client_passes_token_with_supported_parameter(monkeypatch):
    captured = {}

    class FakeClient:
        def __init__(self, space, **kwargs):
            captured["space"] = space
            captured["kwargs"] = kwargs

    monkeypatch.setattr(main, "Client", FakeClient)
    main._create_hf_client("example/space", "hf_test_token")

    assert captured["space"] == "example/space"
    assert captured["kwargs"] == {"hf_token": "hf_test_token", "verbose": False}


def test_hf_client_omits_auth_argument_when_token_is_missing(monkeypatch):
    captured = {}

    class FakeClient:
        def __init__(self, space, **kwargs):
            captured["kwargs"] = kwargs

    monkeypatch.setattr(main, "Client", FakeClient)
    main._create_hf_client("example/space", None)

    assert captured["kwargs"] == {"verbose": False}
