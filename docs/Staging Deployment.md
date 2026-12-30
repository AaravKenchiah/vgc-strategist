# Staging deployment runbook (replay review)

Reproducible packaging for the **Jan 4 private staging** gate: loopback-first by default, optional container bind on all interfaces, pinned Champions mechanics (`npm ci --prefix mechanics`, `@smogon/calc` **0.12.0**), synthetic upload smoke, and no bundled models, replay data, sprite artwork or credentials.

This document is a **runbook**, not a claim of production readiness. Public exposure requires separate security, privacy and asset-rights review before the Jan 11 MVP gate.

## What ships in the image

- `python -m src.review_web` with static UI under `web/`
- Node mechanics adapter under `mechanics/` (installed at image build time)
- Bundled synthetic `web/demo.log` for timeline-only demos

**Not included:** portable probability JSON, private replays, Smogon sprites, PostgreSQL, Spark, Airflow or AWS clients.

## Build and run locally (Docker)

```bash
docker compose -f compose.review.yaml build
docker compose -f compose.review.yaml up --wait
python -m src.deploy_smoke --base http://127.0.0.1:8000
docker compose -f compose.review.yaml down
```

Default publish bind is **127.0.0.1:8000** so the staging demo stays private on the host. Change `REVIEW_PORT` or edit `compose.review.yaml` only after reviewing access boundaries.

### Optional authorized models

Mount trusted portable JSON produced locally (never commit weights):

```bash
docker run --rm -p 127.0.0.1:8000:8000 \
  -v "$PWD/data/processed/review-model-extended-v1.json:/run/models/bo3.json:ro" \
  vgc-strategist-review \
  python -m src.review_web --host 0.0.0.0 --mechanics --model /run/models/bo3.json
```

Mechanics-only operation (no `--model`) is acceptable for staging when models cannot be served safely.

## Native start (no Docker)

```bash
npm ci --prefix mechanics --ignore-scripts --no-audit --no-fund
python3 -m src.review_web --mechanics
python3 -m src.deploy_smoke --base http://127.0.0.1:8000
```

Container / PaaS bind example (enables remote Host/Origin gate bypass automatically):

```bash
python3 -m src.review_web --host 0.0.0.0 --port "${PORT:-8000}" --mechanics
```

Environment variables:

| Variable | Purpose |
| --- | --- |
| `PORT` | Listen port (default `8000`) |
| `VGC_HOST` | Default bind address when `--host` omitted |

## Health and smoke checks

| Check | Command / path |
| --- | --- |
| Liveness | `GET /api/health` → `{"status":"ok",...}` (no sensitive fields) |
| Synthetic upload | `python -m src.deploy_smoke --base http://HOST:PORT` posts bundled `demo.log` to `/api/review` |
| Index audit before push | `python -m src.audit_public_repo` |

## Security and privacy (read before widening access)

1. **No authentication** — anyone who can reach the listener can POST replays (up to **8 MiB** per request). Uploads are processed in memory only and are not written to disk by the server, but traffic is still sensitive VGC replay content.
2. **Loopback gate** — default `127.0.0.1` binding plus Host/Origin checks block casual cross-site and remote access. Binding `0.0.0.0` or `--allow-remote` removes that gate; use a private network, VPN or authenticated reverse proxy for staging.
3. **Single-user threading model** — `ThreadingHTTPServer` with read timeouts; not hardened against deliberate resource exhaustion.
4. **CSP** — restrictive policy remains; uploaded HTML is never executed in the browser (inert log extraction server-side).
5. **Sprites** — optional `sprite-pack` must be mounted at runtime with authorization; never bake artwork into public images.

Do **not** point the Jan 12+ frozen prospective evaluation workflows at this service; evaluation remains offline and untouched.

## Zero-cost hosting notes (no provisioning in-repo)

Suitable targets for a **private** Jan 4 demo typically need: container or `python -m src.review_web`, `PORT` injection, health URL `/api/health`, and either loopback VPN tunnel or authenticated edge proxy before any public Jan 11 decision. Document actual host costs and asset rights in the Jan 5–10 blocker pass; this repository does not create cloud accounts.

## Rollback

- **Compose:** `docker compose -f compose.review.yaml down`
- **Container platform:** stop or roll back to the previous image digest; no database migrations apply to this service.

## Verification expectations

CI workflow **review-deploy-check** builds the image, waits for health, and runs `src.deploy_smoke`. Full frontend and mechanics regression suites remain in **model-check** and local `unittest`/`node --test` runs documented in [[Replay Interface]].