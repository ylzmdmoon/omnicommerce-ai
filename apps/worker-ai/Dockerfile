FROM ghcr.io/astral-sh/uv:0.8.0 AS uv

FROM python:3.12.11-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV PYTHONPATH=/app/src
ENV UV_COMPILE_BYTECODE=1
ENV UV_LINK_MODE=copy
COPY --from=uv /uv /uvx /bin/
COPY apps/worker-ai/pyproject.toml apps/worker-ai/uv.lock ./
RUN uv sync --frozen --no-dev
COPY --chown=nobody:nogroup apps/worker-ai/src src
ENV PATH="/app/.venv/bin:$PATH"
USER nobody
EXPOSE 8000
CMD ["uvicorn", "omnicommerce_ai_worker.main:app", "--host", "0.0.0.0", "--port", "8000"]
