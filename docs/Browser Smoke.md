# Real-browser synthetic replay smoke

The `Replay browser smoke` GitHub Actions workflow uses a standard public-repo
Linux runner and [Playwright Python 1.62](https://playwright.dev/python/docs/release-notes)
pinned to 1.62.0. The matching headless Chromium shell is installed only for
development QA using the [official browser installer](https://playwright.dev/python/docs/browsers).
No browser package is an application runtime dependency; no private data,
models or sprites are used.

A new isolated browser context uploads the bundled six-turn synthetic log with
the mechanics service enabled. Both 1440×900 and 390×844 viewports check
document width, arena and outcome fit, idle toggle, species base-stat inspector
without arena reflow, keyboard dismissal and focus restoration, continuous
playback through the final recorded result, and restart. During that
playback the smoke also asserts that recorded switch-ins keep species type
labels and the base-stat control, and that the arena height and play control
stay within 1 CSS pixel. Explicit external
requests, browser errors and failed app responses fail the test. This is a
Chromium smoke, not an FPS benchmark, iOS Safari certification, accessibility
audit, or public hosting verification.

To run locally with a supported Chromium installation (do not retry if a
browser download is blocked by the environment):

```sh
npm ci --prefix mechanics --ignore-scripts --no-audit --no-fund
python -m pip install playwright==1.62.0
python -m playwright install --only-shell chromium
python -m src.review_web --host 127.0.0.1 --port 18081 --mechanics
# In a second terminal, at the repository root:
python -m scripts.review_browser_smoke
```

The test is deliberately opt-in rather than imported by the normal unittest
suite. A successful CI execution is required before claiming the actual
browser smoke passed. Hosted TLS, upload disclosure, asset permissions and
device performance remain separate release gates.


The smoke additionally starts an isolated test-only HTTP loopback server using
the authenticated synthetic preview handler and synthetic Basic credentials.
It covers automatic example, hidden private-input controls, both perspectives,
example reload and final playback, and verifies direct wrong-replay/team POSTs
are refused without entering replay analysis. This emulates UI/auth behavior
only: real TLS and external Host/Origin remain separate staging gates.

## Timeline keyboard regression

On the bundled six-turn replay, start playback with Enter and Tab twice
from Play to the selected turn. Wait for turn 2 to become selected.
Focus must now be on turn 2 and the document must remain within one CSS
pixel of its previous scroll position. Enter should pause on turn 2.
Home returns focus and selection to turn 1 for the rest of the smoke.
Run this sequence at both desktop and phone widths.
