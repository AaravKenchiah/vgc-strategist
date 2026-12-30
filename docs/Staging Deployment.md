# Staging deployment runbook (replay review)

Reproducible packaging for the **Jan 4 private staging** gate: loopback-first by default, optional container bind on all interfaces, pinned Champions mechanics (`npm ci --prefix mechanics`, `@smogon/calc` **0.12.0**), synthetic upload smoke, and no bundled models, replay data, sprite artwork or credentials.

This document is a **runbook**, not a claim of production readiness. Public exposure requires separate security, privacy and asset-rights review before the Jan 11 MVP gate. The authenticated staging mode is for a small private test audience; it does not make this server production-ready.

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
python3 -m src.launch_review
# Separate terminal: synthetic upload with mechanics required.
python3 -m src.deploy_smoke --base http://127.0.0.1:8000 --require-mechanics
```

The native launcher is intentionally local-only, runs an offline synthetic
mechanics preflight and does not install anything. It loads both trusted
standard local model artifacts or neither; `--require-models` makes missing or
incompatible models an error, and `--mechanics-only` skips reading either.
`--check` exits after preflight; `--port` changes the loopback port.
For staging use the explicit deployment command below, not the native launcher.

Container / PaaS bind example (**requires** explicit trusted Host/Origin matching the host-facing publish port):

```bash
export REVIEW_PORT=8000
python3 -m src.review_web --host 0.0.0.0 --port 8000 --mechanics \
  --trusted-host "127.0.0.1:${REVIEW_PORT}" \
  --trusted-origin "http://127.0.0.1:${REVIEW_PORT}"
```

Environment variables:

| Variable | Purpose |
| --- | --- |
| `PORT` | Listen port (default `8000`) |
| `VGC_HOST` | Default bind address when `--host` omitted |
| `VGC_TRUSTED_HOST` | Exact `Host` header clients must send (required on non-loopback bind) |
| `VGC_TRUSTED_ORIGIN` | Exact browser `Origin` for cross-origin POSTs (required on non-loopback bind) |

## Health and smoke checks

| Check | Command / path |
| --- | --- |
| Liveness | `GET /api/health` with trusted `Host` → `{"status":"ok"}` only |
| Synthetic upload | `python -m src.deploy_smoke --base http://HOST:PORT` posts bundled `demo.log` to `/api/review` |
| Index audit before push | `python -m src.audit_public_repo` |

## Security and privacy (read before widening access)

1. **Loopback mode has no authentication** — only publish it on a trusted local network. Externally named HTTPS staging requires a strong secret and HTTP Basic authentication. Local clients can POST replays (up to **8 MiB** per request). External HTTPS staging accepts only the exact bundled synthetic log with a valid perspective and no additional fields; team validation is refused. It cannot serve model artifacts or a local sprite pack. Uploads are processed in memory only and are not written to disk by the server. A host or proxy still receives bytes for rejected requests; this is not a guarantee of transport privacy.
   The upload form explicitly identifies server-side processing of replay and team text. Saved team profiles remain browser-local, but preview and analysis sends team text to the server. The server-rendered preview hides replay upload, team and artwork inputs, and provides only the synthetic example. Do not submit private data; privacy, asset and hosting clearance remain separate release gates.
2. **Trusted Host/Origin** — default loopback binding auto-configures `127.0.0.1:PORT` and `http://127.0.0.1:PORT`. Container binds on `0.0.0.0` **keep** the gate: set `VGC_TRUSTED_HOST` / `VGC_TRUSTED_ORIGIN` to the **published** loopback port (see `compose.review.yaml`). Wildcards, remote bypass flags and absent non-loopback trusted config are rejected. Absent `Origin` is allowed only when `Host` already matches. Use a private network, VPN or authenticated reverse proxy for staging — not public exposure.
3. **Bounded single-user server** — at most eight accepted connection workers; excess sockets close before auth (client/proxy may report a connection error). One POST may read, decode, analyze and respond at a time across replay review and team validation. Authorized concurrent POSTs receive `503` with `Retry-After: 1`; retry after the prior upload finishes. Missing lengths, duplicate/malformed lengths and any Transfer-Encoding are rejected before reading; the 8 MiB limit and ten-second socket inactivity timeout remain. Each connection has a 15-second total monotonic request-line/header read deadline and each admitted body has a separate 30-second total read deadline (not extended by trickle traffic). Expired header reads close the socket; expired body reads return a generic 408 when possible and release the POST permit. The JSON request and any embedded replay JSON accept at most 4,096 scanned string/structural tokens and 16 levels of container nesting before materializing JSON; replay content inside strings does not count toward these limits. The web entry point additionally rejects logs over 10,000 lines, 16,384 chars per line, 200 turn markers, 1,000 move markers or 128 distinct move/item/ability reveals (including raw split branches). Mechanics retains its existing 100-turn cap, 24 move-snapshots per turn and 12-second subprocess timeout. These are read deadlines only, not a hard total CPU/analysis deadline or a per-client rate limit. HTML extraction, large replay processing, response writes and worst-supported mechanics workloads still require dedicated abuse/footprint testing before public use; the existing Node timeout does not preempt Python analysis.
4. **CSP** — restrictive policy remains; uploaded HTML is never executed in the browser (inert log extraction server-side).
5. **Sprites** — optional `sprite-pack` must be mounted at runtime with authorization; never bake artwork into public images.

Do **not** point the Jan 12+ frozen prospective evaluation workflows at this service; evaluation remains offline and untouched.

## Zero-cost hosting notes (no provisioning in-repo)

Suitable targets for a **private** Jan 4 demo typically need: container or `python -m src.review_web`, `PORT` injection, health URL `/api/health`, and either loopback VPN tunnel or authenticated edge proxy before any public Jan 11 decision. Document actual host costs and asset rights in the Jan 5–10 blocker pass; this repository does not create cloud accounts.

## Rollback

- **Compose:** `docker compose -f compose.review.yaml down`
- **Container platform:** stop or roll back to the previous image digest; no database migrations apply to this service.

## Verification expectations

CI workflow **review-deploy-check** builds the image, waits for health, runs `src.deploy_smoke --require-mechanics` under 512 MiB RAM (no swap) and 0.1 CPU, and runs actual-socket overload/framing, trickle deadline and JSON shape tests on the runner. This representative synthetic smoke is not a worst-case load benchmark or observed Render performance. Full frontend and mechanics regression suites remain in **model-check** and local `unittest`/`node --test` runs documented in [[Replay Interface]].

## Candidate cloud-first staging: Render Free (no service created)

Render's [free service documentation](https://render.com/docs/free) permits a hobby Docker web service,
750 workspace instance-hours per month, with cold starts and an ephemeral filesystem. With no payment method,
exhausted bandwidth/pipeline allowances suspend service/builds rather than incur charges.
Do not add payment details, paid compute, storage, AWS, or a database for this preview.
[Free compute](https://render.com/docs/compute-plans) is 0.1 CPU and 512 MB; validate resource
bounds and performance on that footprint before any public endpoint. Render's truly private service
type is not free; the preview uses a TLS-terminated web service protected by staging credentials.

Conditional configuration, only after the deploy gates:
- Docker runtime; exact integration branch and verified commit; automatic deploy off until review.
- Use the assigned HTTPS service origin and matching host, including implicit port 443.
  Example placeholders: `VGC_TRUSTED_HOST=preview.example.invalid`,
  `VGC_TRUSTED_ORIGIN=https://preview.example.invalid`.
- Set `VGC_STAGING_PASSWORD` privately in the hosting dashboard to a unique random 24–128
  printable ASCII character value. Never commit or log it. Staging username is `review`.
  External origins refuse startup without HTTPS and a valid strong password. All UI/assets/API routes
  require credentials except the exact-host minimal liveness route. TLS must be enforced at the trusted
  proxy; Basic auth is not safe over plaintext. No external origin or forwarded-host inference.
- Health path: `/api/health`. The host-facing origin must match the trusted configuration, including health.
  See [health-check headers](https://render.com/docs/health-checks) and [TLS and PORT](https://render.com/docs/web-services).
- Smoke: set the same secret in the local environment through a secure mechanism,
  run `python -m src.deploy_smoke --base https://<assigned-host> --staging-acceptance`
  and unset the secret afterwards. This strict acceptance gate uses only bundled synthetic
  data and a fabricated rejection marker. It verifies minimal unauthenticated health,
  Basic challenges for UI/assets/APIs, authenticated static assets and preview mode,
  hostile Origin and non-demo/team rejection without marker reflection, empty sprite
  manifest, and complete six-turn mechanics reports from both perspectives without
  model availability. It allows a cold start, rejects redirects, uses normal TLS
  certificate verification and prints no request payload, response body or credential.
  A nonzero exit is a release blocker; do not weaken the gate if the actual host
  behaves differently. Separately verify browser login/playback and proxy security
  (HTTP-to-HTTPS redirection, Host preservation, no real inputs).
- Start mechanics-only. Never bundle private models, replay content or restricted sprites.
- Before enabling a public endpoint: bound concurrent work, test memory/CPU and abuse cases; confirm
  third-party hosting privacy, data and asset permissions and access. Keep the existing private
  loopback fallback until these gates are verified.

Alternative: [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) on an awake
developer host provides private tailnet access, with a [free personal plan](https://tailscale.com/pricing?plan=personal).
It is not cloud-first and requires the host to stay awake. Do not enable Funnel.
