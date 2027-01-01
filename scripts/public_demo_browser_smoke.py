"""Real browser checks for the static public demo (optional Playwright)."""
import functools
import os
import re
import tempfile
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from src.export_public_demo import OUTPUT_FILES, build


class StaticHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def check_viewport(browser, base, width, height):
    context = browser.new_context(viewport={"width": width, "height": height},
                                  has_touch=width == 390, reduced_motion="reduce", service_workers="block")
    page = context.new_page()
    page.set_default_timeout(20_000)
    requests, errors, rejected = [], [], []
    permitted = {base + "/", *(base + "/" + name for name in OUTPUT_FILES)}
    # A browser may automatically request the favicon at the origin root.
    origin = urlsplit(base)
    permitted.add(f"{origin.scheme}://{origin.netloc}/favicon.ico")
    loaded = set()

    def restrict(route):
        request = route.request
        requests.append((request.method, request.url))
        if request.method == "GET" and request.url in permitted:
            if request.url.endswith("/favicon.ico"):
                route.fulfill(status=204, body="")
            else:
                route.continue_()
        else:
            rejected.append((request.method, request.url))
            route.abort()

    context.route("**/*", restrict)
    page.on("response", lambda r: loaded.add(r.url) if r.status == 200 else None)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    try:
        page.goto(base + "/", wait_until="load")
        expect(page.locator("#status")).to_contain_text("Synthetic example loaded", timeout=20_000)
        expect(page.locator("#results")).to_be_visible()
        expect(page.locator("#outcome")).to_have_text("Defeat")
        expect(page.locator("#source")).to_contain_text("Synthetic example")
        expect(page.locator("footer")).to_have_text(
            "Independent educational project · Completed battles only · Precomputed synthetic replay · runs in your browser")
        expect(page.locator("#turn-position")).to_have_text("Turn 1 · 1 of 6")
        expect(page.locator("#no-model")).to_contain_text("not included in this public synthetic demo")
        assert page.locator("#boards .mon-sprite").count() == 0
        assert page.locator("#boards .mon-emblem").count() == 4
        for selector in ("#file", "#analyze", "#team-panel", ".sprite-panel"):
            expect(page.locator(selector)).to_be_hidden()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        assert page.evaluate("localStorage.length") == 0
        required = {base + "/", *(base + "/" + name for name in OUTPUT_FILES - {"index.html"})}
        assert required <= loaded, f"missing static resources: {required - loaded}"
        before_interactions = list(requests)
        for side, outcome, recorded, alternative, response in [
            ("p1", "Defeat", "Fake Out → slot P2B", "Fake Out → slot P2A", "Extreme Speed → slot P1A"),
            ("p2", "Victory", "Flamethrower → slot P1B", "Extreme Speed → slot P1A", "Fake Out → slot P2A"),
        ]:
            if side == "p2":
                page.locator("#new-replay").click()
                expect(page.locator("#preview-privacy")).to_contain_text("Public demo")
                expect(page.locator("#file")).to_be_hidden()
                page.locator('input[name="side"][value="p2"]').check()
            expect(page.locator("#outcome")).to_have_text(outcome)
            expect(page.locator("#coach-example-title")).to_have_text("Recorded pair vs supported pair")
            expect(page.locator("#coach-example")).to_contain_text("Shared hypothetical opposing response")
            expect(page.locator("#coach-example")).to_contain_text(response)
            rows = page.locator("#coach-contrast li")
            expect(rows).to_have_count(2)
            expect(rows.first).to_contain_text(recorded)
            expect(rows.first).to_contain_text("recorded move/target slots")
            expect(rows.last).to_contain_text(alternative)
            expect(rows.last).to_contain_text("included alternative")
            limits = page.locator("#coach-example-limits summary")
            limits.click()
            expect(page.locator("#coach-example-scope")).to_contain_text("Both envelopes are hypothetical")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            limits.click()

            turns = page.locator("#turn-buttons button")
            turns.first.scroll_into_view_if_needed()
            turns.first.focus()
            top = page.evaluate("scrollY")
            arena = page.locator("#boards").bounding_box()
            if width == 390:
                turns.last.tap()
            else:
                turns.first.press("End")
            expect(page.locator("#turn-position")).to_have_text("Turn 6 · 6 of 6")
            assert abs(page.evaluate("scrollY") - top) <= 1, (top, page.evaluate("scrollY"))
            after = page.locator("#boards").bounding_box()
            assert all(abs(after[k] - arena[k]) <= 1 for k in ("x", "y", "width", "height"))
            page.evaluate("window.scrollTo(0, 0)")
            page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))")
            assert page.evaluate("scrollY === 0 && !document.body.style.minHeight"), page.evaluate("document.body.style.minHeight")
            turns.last.press("Home")
            expect(page.locator("#turn-position")).to_have_text("Turn 1 · 1 of 6")
            play = page.locator("#play-turns")
            play.click()
            expect(play).to_have_attribute("aria-label", "Replay from beginning", timeout=90_000)
            expect(page.locator("#turn-position")).to_have_text("After turn 6 · 6 of 6")
            expect(page.locator("#battle-action")).to_have_text("Final result: " + outcome)
            expect(page.locator("#next")).to_be_disabled()
            play.click()
            expect(page.locator("#turn-position")).to_have_text(re.compile(r"\bturn 1\b", re.I))
            play.click()
        assert page.evaluate("localStorage.length") == 0
        assert requests == before_interactions, f"new requests during replay interaction: {requests}"
        assert not rejected, f"unpermitted network requests: {rejected}"
        assert not errors, f"browser console/page errors: {errors}"
        print(f"{origin.path or '/'} {width}x{height}: both synthetic perspectives, all six turns, restart, no uploads or interaction network requests", flush=True)
    finally:
        context.close()


def main():
    with tempfile.TemporaryDirectory() as tmp:
        output = Path(tmp) / "vgc-strategist"
        build(output)
        with sync_playwright() as playwright:
            launch = {"headless": True}
            if executable := os.environ.get("VGC_TEST_CHROMIUM"):
                launch["executable_path"] = executable
            browser = playwright.chromium.launch(**launch)
            try:
                # Serve the same artifact both at an origin root and a
                # project-style subpath; no source files in this temp root.
                for directory, prefix, width, height in [
                    (output, "", 1440, 900), (output, "", 390, 844),
                    (Path(tmp), "/vgc-strategist", 1440, 900), (Path(tmp), "/vgc-strategist", 390, 844)
                ]:
                    handler = functools.partial(StaticHandler, directory=directory)
                    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
                        thread = threading.Thread(target=server.serve_forever, daemon=True)
                        thread.start()
                        try:
                            check_viewport(browser, f"http://127.0.0.1:{server.server_port}{prefix}", width, height)
                        finally:
                            server.shutdown()
                            thread.join()
            finally:
                browser.close()


if __name__ == "__main__":
    main()
