from omnicommerce_ai_worker.logging import redact_secrets


def test_secret_fields_are_redacted() -> None:
    event = redact_secrets(
        None,
        "info",
        {
            "event": "test",
            "token": "do-not-log",
            "context": {"authorization": "also-do-not-log"},
        },
    )
    assert event["token"] == "[REDACTED]"
    assert event["context"]["authorization"] == "[REDACTED]"
    assert "do-not-log" not in str(event)
