# Portable replay-review image: Python 3.12 + pinned Node mechanics (@smogon/calc 0.12.0).
# No models, replay uploads, sprite artwork or credentials are bundled.
FROM node:22-bookworm-slim AS nodebin

FROM python:3.12-slim-bookworm AS base
COPY --from=nodebin /usr/local/bin/node /usr/local/bin/node
COPY --from=nodebin /usr/local/bin/npm /usr/local/bin/npm
COPY --from=nodebin /usr/local/lib/node_modules /usr/local/lib/node_modules

WORKDIR /app
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONPATH=/app \
    PORT=8000 \
    VGC_TRUSTED_HOST=127.0.0.1:8000 \
    VGC_TRUSTED_ORIGIN=http://127.0.0.1:8000

COPY mechanics/package.json mechanics/package-lock.json ./mechanics/
RUN npm ci --prefix mechanics --ignore-scripts --no-audit --no-fund

COPY mechanics/ ./mechanics/
COPY src/ ./src/
COPY web/ ./web/

RUN useradd --system --home /app --shell /usr/sbin/nologin app \
    && chown -R app:app /app
USER app

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import os,urllib.request; p=os.environ.get('PORT','8000'); urllib.request.urlopen(f'http://127.0.0.1:{p}/api/health', timeout=4)"

# Mechanics enabled; mount trusted JSON models at runtime if authorized.
CMD ["python", "-m", "src.review_web", "--host", "0.0.0.0", "--mechanics"]