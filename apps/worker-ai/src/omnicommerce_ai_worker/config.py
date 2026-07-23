from functools import lru_cache
from typing import Literal

from pydantic import Field, RedisDsn
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=True,
    )

    node_env: Literal["development", "test", "production"] = Field(
        default="development", alias="NODE_ENV"
    )
    app_version: str = Field(default="0.1.0", alias="APP_VERSION")
    git_commit: str | None = Field(default=None, alias="GIT_COMMIT")
    redis_url: RedisDsn = Field(alias="REDIS_URL")
    host: str = Field(default="0.0.0.0", alias="AI_WORKER_HOST")
    port: int = Field(default=8000, ge=1, le=65535, alias="AI_WORKER_PORT")
    log_level: Literal["critical", "error", "warning", "info", "debug"] = Field(
        default="info", alias="LOG_LEVEL"
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()
