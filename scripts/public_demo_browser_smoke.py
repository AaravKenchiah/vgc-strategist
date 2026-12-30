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
                                  reduced_motion="reduce", service_workers="block")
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
        page.locator("#new-replay").click()
        expect(page.locator("#preview-privacy")).to_contain_text("Public demo")
        expect(page.locator("#file")).to_be_hidden()
        page.locator('input[name="side"][value="p2"]').check()
        expect(page.locator("#outcome")).to_have_text("Victory")
        expect(page.locator("#turn-position")).to_have_text("Turn 1 · 1 of 6")
        page.locator("#turn-buttons button").last.click()
        expect(page.locator("#turn-position")).to_have_text("Turn 6 · 6 of 6")
        page.locator("#turn-buttons button").first.click()
        expect(page.locator("#turn-position")).to_have_text("Turn 1 · 1 of 6")
        page.locator("#play-turns").click()
        expect(page.locator("#play-turns")).to_have_attribute("aria-label", "Replay from beginning",
                                                            timeout=90_000)
        expect(page.locator("#turn-position")).to_have_text("After turn 6 · 6 of 6")
        expect(page.locator("#battle-action")).to_have_text("Final result: Victory")
        expect(page.locator("#next")).to_be_disabled()
        page.locator("#play-turns").click()
        expect(page.locator("#turn-position")).to_have_text(re.compile(r"\bturn 1\b", re.I))
        page.locator("#play-turns").click()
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
                    (output, "", 1280, 900), (Path(tmp), "/vgc-strategist", 390, 844)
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
