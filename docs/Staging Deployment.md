# Staging deployment runbook (replay review)

Reproducible packaging for the **Jan 4 private staging** gate: loopback-first by default, optional container bind on all interfaces, pinned Champions mechanics (`npm ci --prefix mechanics`, `@smogon/calc` **0.12.0**), synthetic upload smoke, and no bundled models, replay data, sprite artwork or credentials.

This document is a **runbook**, not a claim of production readiness. Public exposure requires separate security, privacy and asset-rights review before the Jan 11 MVP gate. The authenticated staging mode is for a small private test audience; it does not make this server production-ready.

## Jan 4 acceptance record

- [x] **Local only.** At integration commit `b20e0f45d1d5884616043560aa038c0ebda43d7a`,
  the mechanics-only preflight, loopback launch, health, index and synthetic
  upload passed with mechanics on all six turns. Repeat the native commands
  below for each candidate. Health alone checks liveness.
- [ ] **Identify the package.** From a clean checkout, compare
  `git rev-parse HEAD` with the reviewed integration commit and its CI run.
  Record `git rev-parse HEAD^{tree}`, the build ID and immutable image
  digest or platform deploy ID in the release record. For a private snapshot,
  verify the shipped code against that source and record the snapshot commit
  separately. Record the previous verified deploy ID and configuration mode
  before promotion. A branch name or mutable tag cannot identify either build.
- [ ] **Keep releases separate.** Follow [Public Demo](Public%20Demo.md) for the static
  synthetic export only. No uploads, models, private sprites or real data.
  The private deployment repository connector was unavailable at this check.
  Private Render provenance, packaging and hosted checks remain pending.
  No current deployment is inferred from local results.
- [ ] **Private Render only.** Confirm authenticated `--render-full` startup
  and the actual release gate below using synthetic data with models off
  and no private sprites. After idle spin-down, record time to exact-host
  `GET /api/health` (200, `{"status":"ok"}`) and first successful authenticated
  six-turn upload, then repeat warm. Verify both perspectives. Keep real
  inputs blocked until all release gates pass. On failure suspend the
  candidate or restore the recorded verified build and mode, then repeat
  access and synthetic checks. Keep Jan 12 frozen evaluation offline and separate.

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
python3 -m src.launch_review --check --mechanics-only
python3 -m src.launch_review --mechanics-only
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

1. **Loopback mode has no authentication** — only publish it on a trusted local network. Externally named HTTPS staging requires a strong secret and HTTP Basic authentication. Local clients can POST replays (up to **8 MiB** per request). Ordinary external HTTPS staging accepts only the exact bundled synthetic log with a valid perspective and no additional fields; team validation is refused. It cannot serve model artifacts or a local sprite pack. The explicit owner-only Tailscale Serve and authenticated Render full-cloud modes below are opt-in exceptions. Uploads are processed in memory only and are not written to disk by the server. A host or proxy still receives bytes for rejected requests; this is not a guarantee of transport privacy.
   The upload form explicitly identifies server-side processing of replay and team text. Saved team profiles remain browser-local, but preview and analysis sends team text to the server. The server-rendered preview hides replay upload, team and artwork inputs, and provides only the synthetic example. Never submit private data to the synthetic hosted preview. The private Serve and full-cloud modes may accept authorized uploads only after their actual deployment gates below pass; privacy, asset and hosting clearance remain separate release gates.
2. **Trusted Host/Origin** — default loopback binding auto-configures `127.0.0.1:PORT` and `http://127.0.0.1:PORT`. Container binds on `0.0.0.0` **keep** the gate: set `VGC_TRUSTED_HOST` / `VGC_TRUSTED_ORIGIN` to the **published** loopback port (see `compose.review.yaml`). Wildcards, remote bypass flags and absent non-loopback trusted config are rejected. Absent `Origin` is allowed only when `Host` already matches. Use a private network, VPN or authenticated reverse proxy for staging — not public exposure.
3. **Bounded single-user server** — at most eight accepted connection workers; excess sockets close before auth (client/proxy may report a connection error). One POST may read, decode, analyze and respond at a time across replay review and team validation. Authorized concurrent POSTs receive `503` with `Retry-After: 1`; retry after the prior upload finishes. Missing lengths, duplicate/malformed lengths and any Transfer-Encoding are rejected before reading; the 8 MiB limit and ten-second socket inactivity timeout remain. Each connection has a 15-second total monotonic request-line/header read deadline and each admitted body has a separate 30-second total read deadline (not extended by trickle traffic). Expired header reads close the socket; expired body reads return a generic 408 when possible and release the POST permit. The JSON request and any embedded replay JSON accept at most 4,096 scanned string/structural tokens and 16 levels of container nesting before materializing JSON; replay content inside strings does not count toward these limits. The web entry point additionally rejects logs over 10,000 lines, 16,384 chars per line, 200 turn markers, 1,000 move markers or 128 distinct move/item/ability reveals (including raw split branches). Mechanics retains its existing 100-turn cap, 24 move-snapshots per turn and 12-second subprocess timeout. These are read deadlines only, not a hard total CPU/analysis deadline or a per-client rate limit. HTML extraction, large replay processing, response writes and worst-supported mechanics workloads still require dedicated abuse/footprint testing before public use; the existing Node timeout does not preempt Python analysis.
4. **CSP** — restrictive policy remains; uploaded HTML is never executed in the browser (inert log extraction server-side).
5. **Sprites** — optional `sprite-pack` requires authorization. Never bake artwork into public images; only a separately approved private deployment snapshot may include it.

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

## Private Mac hosting: owner-only Tailscale Serve (not Funnel)

This is the full local review app accessed through the owner's tailnet, not
the synthetic-only public-host preview. The Mac must be awake, running the
app and signed into the same personal tailnet as the phone. No new paid
hosting is required. Do not expose the service through Funnel, router port
forwarding, shared devices, LAN listeners, or arbitrary reverse proxies.

[Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) injects
authenticated identity headers and removes client-supplied versions. Funnel
and tagged-device requests lack these identities; shared-device users may
have them. The backend trusts this boundary only on exact IPv4 loopback
(`127.0.0.1`), with an exact HTTPS `device.tailnet.ts.net` authority,
a single matching `Tailscale-User-Login` for the owner's ASCII login, and a
separate strong Basic password. Local Mac processes are inherently trusted.
All routes, including health, static assets, model-backed review, team
validation and local sprites, require both credentials in this mode.
The existing native loopback and synthetic-only hosted modes are unchanged.

### Local preparation and start

1. On the Mac and phone, use the same owner account and verify the tailnet's
   access policy permits **only the owner's approved devices** to reach the
   Mac's Serve HTTPS endpoint. Verify the Mac is not shared, no Funnel is
   configured for this service, and Serve/HTTPS certificates are enabled
   with the owner's approval. Review the actual assigned MagicDNS device
   name and exact login in the Tailscale client; never invent either.
2. Install pinned local mechanics dependencies:
   `npm ci --prefix mechanics --ignore-scripts --no-audit --no-fund`.
   Use the verified existing local model and sprite files; never upload
   artifacts or copy them to a cloud service.
3. Set the following environment variables locally via a secure mechanism
   (do not put secrets or the owner login in command history, repo, .env,
   shell profile, chat or logs):
   - `VGC_TRUSTED_HOST`: exact assigned `device.tailnet.ts.net`;
   - `VGC_TRUSTED_ORIGIN`: matching `https://device.tailnet.ts.net`;
   - `VGC_TAILSCALE_OWNER_LOGIN`: the exact owner login from Tailscale;
   - `VGC_STAGING_PASSWORD`: unique random 24–128 printable ASCII
     characters; Basic username is `review`.

   Run in the verified local checkout. Include both local model flags only
   when those trusted files exist and are compatible:
   ```bash
   python3 -m src.review_web --private-serve --host 127.0.0.1 --port 8000 --mechanics \
     --model data/processed/review-model-extended-v1.json \
     --bo1-model data/processed/bo1-pilot/review-model-bo1-v1.json
   ```
   For mechanics-only preview, omit the two model flags. Existing
   authorized local sprite pack lookup is retained. The explicit Serve
   mode does not accept a public bind or ordinary HTTP origin. Ordinary
   `src.launch_review` remains loopback-native, not the Serve launcher.
4. After the above checks and start, use the installed Tailscale CLI's
   current Serve instructions. The documented foreground command is
   `tailscale serve 8000` (proxy target must be `http://127.0.0.1:8000`).
   Keep the app and Serve running and inspect `tailscale serve status`.
   Verify the service says it is tailnet-only, not public; inspect Funnel
   status and do not change other services or policies without approval.
   If the CLI/HTTPS setup differs, stop and inspect official documentation.
5. **Actual release gate before any private upload:** independently verify
   actual listener is loopback-only; phone opens the exact HTTPS URL with
   normal certificate validation; unauthorized or disconnected client has
   no access, missing/wrong login or password is denied; correct owner's
   authenticated phone loads UI and its assets, and synthetic replay
   playback, both perspectives, team import and any authorized sprite/model
   behavior work. Confirm the Serve edge supplies the original Host and
   exact owner identity and doesn't leak credential or request data in logs.
   A failure is a blocker, not a reason to loosen the Host or identity gate.
   The public `--staging-acceptance` probe intentionally does not apply
   to this full private mode: the actual owner must access through Serve,
   never fake its header from a remote client.

To roll back, stop this foreground Serve command and the review process;
verify the route is gone and unset the private configuration. Do not reset
unrelated Serve services. Keep the app local-only if the access boundary,
asset permissions or phone connection cannot be verified. The January 12+
offline model evaluation remains separate.

## Explicit full analysis on Render Free (separate from synthetic preview)

Only enable this mode after the owner authorizes Render processing and the
deployment boundary is verified. It is a password-protected web service at
a public URL, **not** a private network service, and Render's infrastructure
receives replay and team text. The application processes uploads in memory
without writing files, logs no request paths/bodies/credentials, identifies
cloud processing beside its upload form, and sends no-store responses.
This is not a promise that the host never logs or retains anything. Use only
authorized material. No public model downloads, raw data routes, or upload
route for server artwork exists.

### Configuration and private runtime files

- Choose a Free Docker web service on a workspace with **no payment method**;
  keep automatic deploys and preview environments off. No paid compute,
  databases, disks, additional usage credits or other services. Check
  current [Free constraints](https://render.com/docs/free) before changes.
  Expect a cold start after 15 minutes idle, limited CPU/RAM, ephemeral
  runtime storage and suspension if free allowances are exhausted.
- Select the reviewed integration commit. Set `PORT=10000`,
  `VGC_TRUSTED_HOST` to the exact assigned `<service>.onrender.com`,
  and `VGC_TRUSTED_ORIGIN` to the corresponding HTTPS origin with standard
  port 443. Set `VGC_STAGING_PASSWORD` privately, a unique random 24–128
  printable ASCII characters, Basic username `review`. Never print or
  commit it or pass it on the command line. The app checks the actual
  [Render-provided environment metadata](https://render.com/docs/environment-variables)
  (`RENDER`, service type, hostname, URL and non-PR-preview status); do not
  invent or override these values.
- Set the Render Docker Command explicitly:
  ```bash
  python -m src.review_web --render-full --host 0.0.0.0 --mechanics
  ```
  Ordinary external HTTPS remains synthetic-only without this flag.
  This flag cannot be combined with private Serve. Only the assigned
  Render host and HTTPS edge are supported, not a generic LAN/public
  listener, alternate domains or arbitrary proxies.
- If the approved, trusted portable JSON models are available and fit
  within Render's combined 1 MB [secret-file limit](https://render.com/docs/configure-environment-variables#secret-files),
  supply them as runtime secret files named `review-model-render-bo3.json`
  and `review-model-render-bo1.json`, respectively. Add only the relevant
  flags to the Docker Command:
  ```bash
  --model /etc/secrets/review-model-render-bo3.json \
    --bo1-model /etc/secrets/review-model-render-bo1.json
  ```
  Do not publish, commit, bake or use these files in a Docker build.
  Render [also copies secret files into the build context](https://render.com/docs/docker-secrets);
  both names are explicitly excluded by `.dockerignore`. The application
  user remains non-root with Render's runtime secret group 1000. The reader
  rejects different paths, escaping symlinks, nonregular or oversized files and
  incompatible model domains, with generic startup errors. Render's versioned
  runtime secret projections may resolve inside the canonical secret root;
  the reader then walks that resolved path with no-follow descriptors and
  rejects changes during the read. Never weaken containment or file checks. Without models,
  the app must disclose unavailable probability estimates.
- The optional server sprite pack is **not** transferred or provisioned by
  this code. First verify authorization to host the artwork and measure the
  pack size/count without exposing its content. Free Render's ephemeral
  filesystem and combined 1 MB secret cap generally cannot persist a full
  artwork pack. An explicitly approved **private GitHub deployment snapshot**
  may include only authorized artwork under `deploy-sprites/` in the
  separate private build context. Its separately reviewed Dockerfile must
  copy that directory to `/app/deploy-sprites` as read-only runtime data,
  not into the public source repository or a public image/registry. Use only
  the private deployment repository and confirm access controls and private
  build/image handling before transfer. Never include models, raw replay
  data, secrets, or credentials in this snapshot. Models remain exclusively
  separately configured runtime secret files.
  Only after the approved private snapshot is built and verified can the
  explicit flag `--sprite-pack /app/deploy-sprites` be used. The app rejects
  alternate paths and symlink roots. Without that flag the server sprite
  manifest is empty; browser-local authorized image overrides still work and
  are not uploaded. Verify the pack manifest and authorized image routes,
  image size and cold-start resource impact separately. No paid storage,
  private artifact copy, or actual deployment is performed by this code.

### Actual release gate (no real input before this passes)

The [Render edge](https://render.com/docs/web-services#connecting-from-the-public-internet)
terminates TLS and redirects HTTP to HTTPS; its upstream port is not
directly public. The server requires the exact host, same-origin POSTs,
a single HTTPS forwarded-scheme header and strong Basic authentication
on every app/API/sprite route. Only exact-host minimal `GET /api/health`
is unauthenticated (including Render's internal HTTP health checks).
The forwarded-scheme header is a consistency check, not cryptographic
proxy identity. Verify actual HTTPS certificates and redirection (without
credentials on HTTP), Host/Origin forwarding, scheme replacement,
no direct/public backend route or untrusted workspace peer access, edge
caching disabled, and no access/request body/credential logging. Do not
share the workspace or place untrusted services on its private network.
If any of these fail, return to synthetic-only hosting.

Use only fabricated fixtures at the real endpoint: unauthenticated and
wrong/duplicate credentials must be rejected; authenticated page/assets
load with cloud-processing notice; wrong Host, missing/wrong Origin or
missing/non-HTTPS scheme must fail; raw model paths must remain inaccessible
even with auth. Verify complete six-turn review from both perspectives
and team validation using synthetic inputs, model availability only if the
approved files were loaded, and only authorized sprite manifest/asset
access. Check authenticated responses carry `Cache-Control: no-store` and
do not leak across authenticated/unauthenticated sessions. Test desktop
and phone sign-in and full playback, representative permitted resource use,
and cold-start recovery. Do not repurpose `--staging-acceptance`, which
intentionally enforces the synthetic-only mode. Do not upload actual
replays before these checks pass. Keep the existing bounded server limits;
there is no guarantee of production throughput or worst-case abuse resistance.

Rollback: suspend/remove the specific service (without deleting other
resources), revoke access to its private deployment snapshot/artwork as appropriate,
remove its private runtime files and credentials, or restore
a verified synthetic-only configuration after removing private assets.
Rotate the staging password if access boundaries were ever uncertain.
No new infrastructure, real artifacts, or service provisioning are
performed by this change. Offline prospective model evaluation remains
separate.
