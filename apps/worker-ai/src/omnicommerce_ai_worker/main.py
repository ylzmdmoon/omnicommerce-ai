from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Any, Protocol
from uuid import UUID, uuid4

import structlog
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from redis.asyncio import Redis
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import Response
from structlog.contextvars import bind_contextvars, clear_contextvars

from .config import Settings, get_settings
from .logging import configure_logging

logger = structlog.get_logger("worker-ai")


class PingClient(Protocol):
    async def ping(self) -> bool: ...

    async def aclose(self) -> None: ...


def normalize_correlation_id(candidate: str | None) -> str:
    if candidate is not None:
        try:
            return str(UUID(candidate))
        except ValueError:
            pass
    return str(uuid4())


class CorrelationMiddleware(BaseHTTPMiddleware):
    async def dispatch(
        self,
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        correlation_id = normalize_correlation_id(request.headers.get("x-correlation-id"))
        clear_contextvars()
        bind_contextvars(correlation_id=correlation_id)
        response = await call_next(request)
        response.headers["x-correlation-id"] = correlation_id
        logger.info(
            "request completed",
            method=request.method,
            path=request.url.path,
            status_code=response.status_code,
        )
        clear_contextvars()
        return response


def create_app(settings: Settings | None = None, redis_client: PingClient | None = None) -> FastAPI:
    resolved_settings = settings or get_settings()
    configure_logging(resolved_settings.log_level)
    client: PingClient = redis_client or Redis.from_url(
        str(resolved_settings.redis_url), socket_connect_timeout=2, socket_timeout=2
    )

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        application.state.redis = client
        logger.info("ai worker ready")
        yield
        await client.aclose()

    application = FastAPI(
        title="OmniCommerce AI Worker",
        version=resolved_settings.app_version,
        lifespan=lifespan,
    )
    application.state.settings = resolved_settings
    application.state.redis = client
    application.add_middleware(CorrelationMiddleware)

    @application.get("/health/live")
    async def live() -> dict[str, Any]:
        return {"status": "ok", "checks": {"process": "ok"}}

    @application.get("/health/ready")
    async def ready(request: Request) -> JSONResponse:
        try:
            redis_ready = bool(await request.app.state.redis.ping())
        except Exception:
            redis_ready = False
        payload = {
            "status": "ok" if redis_ready else "unavailable",
            "checks": {"process": "ok", "redis": "ok" if redis_ready else "unavailable"},
        }
        return JSONResponse(payload, status_code=200 if redis_ready else 503)

    return application


app = create_app()
