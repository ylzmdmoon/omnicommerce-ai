from fastapi.testclient import TestClient

from omnicommerce_ai_worker.config import Settings
from omnicommerce_ai_worker.main import create_app

CORRELATION_ID = "5f341b98-760d-4c6d-8219-b0f66a293c5c"


class FakeRedis:
    def __init__(self, ready: bool = True) -> None:
        self.ready = ready

    async def ping(self) -> bool:
        return self.ready

    async def aclose(self) -> None:
        return None


def settings() -> Settings:
    return Settings(REDIS_URL="redis://localhost:6379", NODE_ENV="test")


def test_liveness_and_correlation_id() -> None:
    with TestClient(create_app(settings(), FakeRedis())) as client:
        response = client.get(
            "/health/live", headers={"x-correlation-id": CORRELATION_ID}
        )

    assert response.status_code == 200
    assert response.headers["x-correlation-id"] == CORRELATION_ID
    assert response.json() == {"status": "ok", "checks": {"process": "ok"}}


def test_readiness_checks_redis() -> None:
    with TestClient(create_app(settings(), FakeRedis(ready=False))) as client:
        response = client.get("/health/ready")

    assert response.status_code == 503
    assert response.json()["checks"]["redis"] == "unavailable"
