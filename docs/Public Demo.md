# Public synthetic demo

This is a distinct, static preview of VGC Strategist for anyone with the public
link. The existing authenticated full-analysis deployment remains private and
unchanged. The public demo shows only the repository's bundled synthetic
example, under either player's perspective. It offers replay playback,
recorded-turn observations and precomputed conditional mechanics. It is **not**
a replay-upload service, a model-backed predictor, or a live assistant.

## Build and host

From a clean checkout of the verified public integration branch:

```sh
npm ci --prefix mechanics --ignore-scripts --no-audit --no-fund
python3 -m src.export_public_demo public-demo-dist
```

Use a new or empty output directory. Point a free static host at
`public-demo-dist` (project root is the repo root; no framework/server function,
environment variable, database, secret, storage volume or model required).
The output contains exactly four files: `index.html`, `app.js`, `style.css`,
and `forest-arena.webp`. The forest is the original generated environment
described in [[UI Design]], not game artwork or a sprite. The build neither
copies source directories wholesale nor reads an authorized private sprite
pack, recorded replay collection, user team or model artifact. The source
repository and its other files must not be served as the site root.

For a localhost check:

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory public-demo-dist
```

The builder runs the existing pinned calculator over `web/demo.log` twice,
once for each perspective, with both probability models absent. It refuses to
build if the calculator is unavailable or if a probability model is active.
The existing frontend uses a lexical, in-memory request adapter that answers
only the exact bundled synthetic fixture and an empty sprite manifest. No
request is sent to the private server. The HTML labels the public scope,
marks hidden private controls inert, and enforces a Content Security Policy
that disallows network connections and form submissions. The existing
frontend source is included unchanged, so updates flow into rebuilt previews.
The builder fails closed if a required shared HTML marker changes or the output
directory is not empty. There are no remote fonts, tracking scripts, or
additional dependencies.

This reduces public exposure and runtime resource usage relative to making the
private Python service anonymous. It does not authorize public replay uploads
or distribution of protected artwork. Hosting/CDN access logs are separate
from the application; do not claim the host itself records no traffic.

## Validation

- `python -m unittest tests.test_public_demo -v`: allowlist, synthetic-only
  inputs, hidden/inert controls, CSP, rejection of model/calculator violations,
  changed HTML markers and nonempty or symlink output directories.
- `python -m scripts.public_demo_browser_smoke`: optional real Chromium test
  (Playwright development dependency, as for the existing browser smoke).
  Verifies desktop and narrow viewports, both synthetic perspectives, six-turn
  playback and reset, no external/API/POST requests or network requests during
  replay interaction, no profile storage, visible mode labels and absent uploads.
- `python -m src.audit_public_repo`: run after staging the source changes and
  before publishing; the generated output directory is ignored.

Deployment remains a separate step. Verify the actual static public URL,
mode disclosure, both perspectives, playback, no private assets/routes, and
the host's free plan. The authenticated full-analysis service must remain
unchanged.
