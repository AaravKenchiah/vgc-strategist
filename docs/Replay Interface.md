# Local replay review interface

A browser-based, loopback-only viewer for completed VGC doubles logs. The application uses plain HTML/CSS/JavaScript, a Python standard-library HTTP server, and portable JSON inference. It does not require a running database, Spark, Airflow, AWS or an LLM. No uploads are saved or sent over the internet.

## Run locally

From the repository root, Python 3.12 recommended:

```bash
python3 -m src.review_web
```

Open http://127.0.0.1:8000. For reproducible private staging packaging (Docker, health check and synthetic upload smoke), see [[Staging Deployment]]. The application starts with a synthetic six-turn example; without a model it reports events and observed states but no probabilities. Press Ctrl+C to stop. Select a completed downloaded Showdown HTML replay (.html/.htm), JSON containing a `log` field, or a plain-text protocol log; select your player side. The HTML reader extracts exactly one inert `script[type=text/plain].battle-log-data` block, without executing JavaScript, fetching external files, or rendering uploaded markup. Replay URLs, live matches and remote hosting are not implemented.

To generate the portable model from the trusted private benchmark:

```bash
python -m pip install -r requirements-models.txt
python -m src.review_inference --benchmark data/processed/model-benchmark-md-450-v2 --output data/processed/review-model-extended-v1.json
python -m src.review_web --model data/processed/review-model-extended-v1.json
```

Export to a new filename if the destination exists. The server reads only a local JSON model path supplied at launch; never load untrusted joblib files. The weights remain outside public Git. A downloaded trusted portable JSON can be provided directly with the `--model` argument. The inference runtime itself uses only the standard library.

## Behavior

- Player 1 / Player 2 orientation, completed win/loss/tie, turn count, observed review points.
- Select any logged turn from the chart or keyboard-accessible turn buttons. The view initially selects the largest negative change to the next recorded turn start when one exists.
- Probability trace is a model estimate at each observed **turn start**. The selected turn displays before, after (next recorded turn start, including intervening events and replacements), and net percentage-point change together, with both chart boundaries highlighted. The last turn shows the observed final result separately, with no after probability or change. The board continues to show the before-turn state. No forced 0%/100% terminal point; the observed outcome is reported separately. No prediction outside the loaded model's M-D BO1 or BO3 domain, or when the corresponding local model is absent. The optional separate BO1 model is described in [[BO1 Model]].
- Active board with reported HP, status, observed boost stages, recorded field/weather/side conditions, ordered event evidence, and review observations. No exact hidden HP, names/chat, unobserved reserves, or simulated moves.
- Locally processed uploads (8 MiB request limit); no persistence, no arbitrary file serving, no credentials or network calls. The HTTP listener binds only to 127.0.0.1, checks Host and Origin, and uses a restrictive content security policy. This is a single-user development server, not a hardened multi-user production service. The threaded loopback listener applies a ten-second socket read timeout before parsing headers, so an idle browser connection cannot block all page requests.
- Probability chart is exploratory. The previously explored 78-series holdout is not an independent final test. Turn-to-turn changes are not causal action values; do not label mistakes or propose optimal moves until mechanics and counterfactual evaluation are validated.

## Verification

- The shared training/inference feature extraction reproduced 5,986 modeled perspective vectors from 415 real BO3 games exactly within 1e-12 against the existing Parquet vectors.
- Portable JSON inference matched all 2,993 benchmark physical-turn probabilities (maximum absolute discrepancy 2.22e-16). This is implementation parity, not new model evaluation.
- Standard suite: 82 discovered, 73 passed and 9 optional skips. Seven dedicated web/inference tests passed with ML dependencies enabled, including real synthetic model parity, perspective complementarity, unsupported formats, no outcome/last-event leakage, actual loopback HTTP upload, privacy, origin and request limits. JavaScript syntax checked with Node.
- Browser rendering/interaction smoke could not run locally because the Chromium executable is absent. The page and API are implemented and HTTP-tested; visual layout and real browser interaction still require verification.

An idle TCP connection reproduced the original single-threaded server stall. A regression test now holds one incomplete request open while loading the page, scripts, styles, demo and upload API over separate connections; all succeed. The full standard suite now passes 74 of 83 tests (nine optional skips).

HTML import verified over loopback HTTP with a developer-supplied ten-turn M-D BO1 replay in both orientations; outcome and timeline were returned correctly and probabilities were unavailable as expected. Tests cover exact raw script extraction, CLI .html/.htm, malformed and duplicate data blocks, and HTML/log parity. Standard suite: 86 discovered, 77 passed, nine optional skips. The developer replay remains private.

Next: verify actual browser behavior, freeze the provisional model, obtain a fresh independent test window, and develop a validated mechanics simulator. No cloud publication performed.

The developer confirmed BO1 probability plotting and HTML HP display in desktop Chrome. The before/after outlook is covered by Node tests for signed changes, terminal results, unavailable model, zero values and chart boundaries. Updated layout still requires real browser verification; the Chromium launcher is installed but its executable is absent in this workspace.


## Why the model estimates a probability

The selected turn now shows two grouped explanations: starting estimate relative to a symmetric all-zero reference (exactly 50%), and change relative to the actual next observed turn start. Both use exact grouped Shapley values in probability space, not feature coefficients interpreted directly as percentage points. The seven groups are faints, active HP/availability, statuses, stat stages, field/side conditions, observed Mega evolution, and revealed-information counts. Each group shows its signed contribution and changed or nonzero model inputs. The final turn has no change explanation; unsupported formats have no probability explanation. Effects below 0.05 percentage points are omitted from the display and displayed values are rounded independently.

The reference is a mathematical comparison, not a neutral legal battle state. Group substitutions average over all orders, may create unrealistic mixed inputs, and are not gameplay simulations or causal explanations. The current feature allowlist does not encode species/type matchups, base stats, individual damage mechanics, exact hidden moves/items or player skill. Revealed-information features may be confounded and weights may be counterintuitive, especially in the small BO1 pilot. No retraining, model downloads, cloud deployment or paid API required.

Verified grouped contributions and changes over 693 physical turns across all 88 BO1 games; maximum absolute additivity discrepancy 2.78e-16. Also confirmed real uploaded HTML and BO3 synthetic demo, both orientations in synthetic tests, zero/unsupported/terminal conditions and frontend state resets. The user confirmed the prior before/after UI in desktop Chrome; the updated explanations themselves still require visual verification.
