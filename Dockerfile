# Portable replay-review image: Python 3.12 + pinned Node mechanics (@smogon/calc 0.12.0).
# No models, replay uploads, sprite artwork or credentials are bundled.
FROM node:22-bookworm-slim AS mechanics-build
WORKDIR /app
COPY mechanics/ ./mechanics/
RUN npm ci --prefix mechanics --ignore-scripts --no-audit --no-fund

FROM python:3.12-slim-bookworm AS base
COPY --from=mechanics-build /usr/local/bin/node /usr/local/bin/node

WORKDIR /app
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONPATH=/app \
    PORT=8000 \
    VGC_TRUSTED_HOST=127.0.0.1:8000 \
    VGC_TRUSTED_ORIGIN=http://127.0.0.1:8000

COPY --from=mechanics-build /app/mechanics ./mechanics
COPY src/ ./src/
COPY web/ ./web/

# Render runtime secret files require group 1000; keep the service non-root.
RUN useradd --system --home /app --shell /usr/sbin/nologin app \
    && (getent group 1000 >/dev/null || groupadd --gid 1000 render-secrets) \
    && usermod -aG 1000 app \
    && chown -R app:app /app
USER app

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import os,urllib.request; p=os.environ.get('PORT','8000'); urllib.request.urlopen(urllib.request.Request(f'http://127.0.0.1:{p}/api/health', headers={'Host': os.environ['VGC_TRUSTED_HOST']}), timeout=4)"

# Mechanics enabled; mount trusted JSON models at runtime if authorized.
CMD ["python", "-m", "src.review_web", "--host", "0.0.0.0", "--mechanics"]
