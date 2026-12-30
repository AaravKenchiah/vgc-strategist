# Portable replay-review image: Python 3.12 + pinned Node mechanics (@smogon/calc 0.12.0).
# No models, replay uploads, sprite artwork or credentials are bundled.
FROM python:3.12-slim-bookworm AS base

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates gnupg \
    && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONPATH=/app \
    PORT=8000

COPY mechanics/package.json mechanics/package-lock.json ./mechanics/
RUN npm ci --prefix mechanics --ignore-scripts --no-audit --no-fund

COPY mechanics/ ./mechanics/
COPY src/ ./src/
COPY web/ ./web/

RUN useradd --system --home /app --shell /usr/sbin/nologin app \
    && chown -R app:app /app
USER app

EXPOSE 8000

# Health probe uses default PORT 8000; override PORT together with compose healthcheck if needed.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8000/api/health || exit 1

# Mechanics enabled; mount trusted JSON models at runtime if authorized.
CMD ["python", "-m", "src.review_web", "--host", "0.0.0.0", "--mechanics"]