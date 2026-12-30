"""Opt-in real Chromium smoke: synthetic replay only, fixed loopback origin.

Install the pinned development-only Playwright version from the workflow.
This is intentionally separate from unittest discovery (no browser dependency
for ordinary application installs or test runs).
"""

from pathlib import Path
import re

from playwright.sync_api import expect, sync_playwright

BASE = "http://127.0.0.1:18081"
DEMO = Path(__file__).resolve().parents[1] / "web" / "demo.log"


def bounds(locator):
    box = locator.bounding_box()
    assert box is not None, f"missing bounding box: {locator}"
    return box


def check_viewport(browser, width: int, height: int):
    """Real DOM, HTTP and rendering checks in one isolated browser context."""
    context = browser.new_context(viewport={"width": width, "height": height})
    page = context.new_page()
    page.set_default_timeout(15_000)
    errors = []
    external_requests = []

    def restrict(route):
        if route.request.url.startswith(BASE + "/"):
            route.continue_()
        else:
            external_requests.append(route.request.url)
            route.abort()

    # No external traffic or credentials; only the synthetic loopback app.
    context.route("**/*", restrict)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("requestfailed", lambda request: errors.append(
        f"Request failed: {request.url} ({request.failure})"))
    # A browser may implicitly request an unspecified favicon; the app has no
    # favicon. All explicit application resource failures remain test failures.
    page.on("response", lambda response: errors.append(
        f"HTTP {response.status} {response.url}")
        if response.status >= 400 and response.url != BASE + "/favicon.ico"
        else None)
    page.on("console", lambda message: errors.append(message.text)
            if message.type == "error" and not
            (message.location.get("url") == BASE + "/favicon.ico" and
             "Failed to load resource" in message.text) else None)

    stage = "initial example"
    try:
        # The application automatically loads its synthetic example at boot.
        # Wait for that request to finish before opening the upload form; the
        # initial review collapses setup and temporarily disables form inputs.
        page.goto(BASE, wait_until="load")
        expect(page.locator("#status")).to_contain_text("Synthetic example loaded without your team",
                                                         timeout=60_000)
        expect(page.locator("#results")).to_be_visible()
        stage = "open upload and submit file"
        page.locator("#new-replay").click()
        expect(page.locator("#upload-privacy")).to_be_visible()
        page.locator("#file").set_input_files(DEMO)
        with page.expect_response(
            lambda response: response.url == BASE + "/api/review"
            and response.request.method == "POST", timeout=60_000
        ) as uploaded:
            page.locator("#analyze").click()
        response = uploaded.value
        assert response.status == 200, f"upload returned {response.status}"
        report = response.json()
        assert report.get("mechanics", {}).get("available"), "mechanics unavailable"
        assert report.get("turn_count") == 6 and report.get("result") == "loss"
        assert not report.get("probability_model", {}).get("available"), "unexpected model"
        expect(page.locator("#status")).to_have_text("Replay analyzed.", timeout=60_000)
        expect(page.locator("#results")).to_be_visible()
        expect(page.locator("#outcome")).to_have_text("Defeat")
        expect(page.locator("#turn-position")).to_have_text("Turn 1 · 1 of 6")

        stage = "viewport geometry"
        # Internal timeline scrolling is allowed; the document itself should
        # fit the viewport and the arena/outcome must not escape horizontally.
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), (
            f"{width}px viewport has horizontal page overflow")
        for selector in ("#boards", "#outcome"):
            box = bounds(page.locator(selector))
            assert box["x"] >= -1 and box["x"] + box["width"] <= width + 1, (
                f"{selector} outside {width}px viewport: {box}")

        stage = "idle toggle"
        idle = page.locator("#idle-motion")
        expect(idle).to_have_attribute("aria-pressed", "true")
        idle.click()
        expect(idle).to_have_attribute("aria-pressed", "false")
        idle.click()
        expect(idle).to_have_attribute("aria-pressed", "true")

        stage = "base-stat inspector"
        opener = page.locator("#boards .mon-dex").first
        opener.scroll_into_view_if_needed()
        arena_before = bounds(page.locator("#boards"))
        arena_before["y"] += page.evaluate("scrollY")
        opener.click()
        inspector = page.locator("#base-stats-dialog")
        expect(inspector).to_be_visible()
        expect(page.locator("#base-stats-title")).to_contain_text("Base stats")
        expect(inspector.locator("progress")).to_have_count(6)
        arena_after = bounds(page.locator("#boards"))
        arena_after["y"] += page.evaluate("scrollY")
        panel_box = bounds(inspector)
        assert panel_box["x"] >= -1 and panel_box["x"] + panel_box["width"] <= width + 1
        assert panel_box["y"] >= -1 and panel_box["y"] + panel_box["height"] <= height + 1
        for key in ("x", "y", "width", "height"):
            assert abs(arena_before[key] - arena_after[key]) <= 1, (
                f"stat inspector changed arena {key}")
        page.keyboard.press("Escape")
        expect(inspector).to_be_hidden()
        expect(opener).to_be_focused()

        stage = "continuous playback and restart"
        # Complete all six recorded turns rather than jumping to the final
        # state; wait on application state, not a brittle fixed sleep.
        play = page.locator("#play-turns")
        play.click()
        expect(play).to_have_attribute("aria-label", "Replay from beginning",
                                       timeout=90_000)
        expect(page.locator("#turn-position")).to_have_text("After turn 6 · 6 of 6")
        expect(page.locator("#battle-action")).to_have_text("Final result: Defeat")
        expect(page.locator("#next")).to_be_disabled()
        expect(page.locator('#boards [data-slot="p1a"]')).to_have_class(
            re.compile(r"\bis-fainted\b"))
        play.click()
        expect(page.locator("#turn-position")).to_have_text(
            re.compile(r"\bturn 1\b", re.I))
        expect(play).to_have_attribute("aria-label", "Pause turns")
        play.click()
        expect(play).to_have_attribute("aria-label", "Play turns")

        stage = "browser resource and console errors"
        assert not external_requests, f"Unexpected external requests: {external_requests}"
        assert not errors, f"Browser errors: {errors}"
        print(f"{width}x{height}: browser upload/mechanics, layout, inspector, "
              "idle, all six turns, final result and restart passed", flush=True)
    except Exception:
        # CI diagnostics are synthetic-only; no replay contents, cookies or
        # credentials are printed. Preserve the original assertion traceback.
        print(f"{width}x{height}: failed during {stage}", flush=True)
        try:
            print("UI status:", page.locator("#status").text_content(timeout=2_000),
                  "turn:", page.locator("#turn-position").text_content(timeout=2_000),
                  "errors:", errors, "external:", external_requests, flush=True)
        except Exception as diagnostic:
            print(f"Could not collect UI state: {diagnostic}", flush=True)
        raise
    finally:
        context.close()


def main():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            for width, height in ((1440, 900), (390, 844)):
                check_viewport(browser, width, height)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
