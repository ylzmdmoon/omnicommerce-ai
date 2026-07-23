import pytest
from pydantic import ValidationError

from omnicommerce_ai_worker.config import Settings


def test_required_redis_url_is_validated() -> None:
    with pytest.raises(ValidationError):
        Settings(REDIS_URL="not-a-redis-url")


def test_invalid_environment_is_rejected() -> None:
    with pytest.raises(ValidationError):
        Settings(REDIS_URL="redis://localhost:6379", NODE_ENV="staging")
