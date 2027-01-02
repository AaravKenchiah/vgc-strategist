"""Opt-in real Chromium smoke: synthetic replay only, fixed loopback origin.

Install the pinned development-only Playwright version from the workflow.
This is intentionally separate from unittest discovery (no browser dependency
for ordinary application installs or test runs).
"""

from pathlib import Path
import base64
import re
import threading
from unittest.mock import patch

from playwright.sync_api import expect, sync_playwright

from src import review_web

BASE = "http://127.0.0.1:18081"
DEMO = Path(__file__).resolve().parents[1] / "web" / "demo.log"


def bounds(locator):
    box = locator.bounding_box()
    assert box is not None, f"missing bounding box: {locator}"
    return box


def check_navigation_stability(page):
    """Clicks select evidence without a viewport jump; explicit links navigate."""
    play = page.locator("#play-turns")
    play.scroll_into_view_if_needed()
    control_top = lambda: play.evaluate("el => el.getBoundingClientRect().top + scrollY")
    original_top = control_top()
    play.click()
    expect(play).to_have_attribute("aria-label", "Pause turns")
    expect(page.locator("#battle-action")).to_be_visible()
    assert abs(control_top() - original_top) <= 1, "playing moved the playback control"
    play.click()
    expect(play).to_have_attribute("aria-label", "Play turns")
    assert abs(control_top() - original_top) <= 1, "pausing moved the playback control"

    # Exercise explicit evidence navigation with reduced motion, making its
    # destination deterministic without relying on a smooth-scroll duration.
    page.emulate_media(reduced_motion="reduce")
    detail_link = page.locator("#coach-details")
    detail_link.scroll_into_view_if_needed()
    fragment = page.evaluate("location.hash")
    history_count = page.evaluate("history.length")
    detail_link.click()
    expect(page.locator("#deep-review")).to_have_attribute("open", "")
    expect(page.locator("#turn-evidence")).to_be_focused()
    assert page.evaluate("location.hash") == fragment, "evidence navigation rewrote the URL"
    assert page.evaluate("history.length") == history_count, "evidence navigation added history"

    card = page.locator("#roadmap-turns .roadmap-card").first
    card.scroll_into_view_if_needed()
    card.focus()
    top = bounds(card)["y"]
    selected_turn = card.locator(".roadmap-card-head strong").text_content()
    page.keyboard.press("Enter")
    expect(card).to_have_attribute("aria-pressed", "true")
    expect(card).to_be_focused()
    expect(page.locator("#turn-position")).to_contain_text(selected_turn)
    assert abs(bounds(card)["y"] - top) <= 4, "turn selection moved the roadmap card"

    page.locator('#workspace-nav [data-target="battle-workspace"]').click()
    expect(page.locator("#battle-workspace")).to_be_focused()
    page.locator("#turn-buttons button").first.click()
    page.locator("#deep-review").evaluate("el => { el.open = false; }")
    page.emulate_media(reduced_motion="no-preference")


def check_timeline_focus(page):
    """Enter on the focused turn must not rewind after automatic advance."""
    play = page.locator("#play-turns")
    turns = page.locator("#turn-buttons button")
    play.scroll_into_view_if_needed()
    play.focus()
    page.keyboard.press("Enter")
    page.keyboard.press("Tab")  # Skip to next turn
    page.keyboard.press("Tab")  # Selected turn
    expect(turns.first).to_be_focused()
    top = page.evaluate("scrollY")
    expect(turns.nth(1)).to_have_attribute("aria-pressed", "true", timeout=20_000)
    assert turns.nth(1).evaluate("el => el === document.activeElement"), (
        "playback advanced to turn 2 but keyboard focus stayed behind")
    assert abs(page.evaluate("scrollY") - top) <= 1, "timeline focus scrolled the page"
    page.keyboard.press("Enter")
    expect(play).to_have_attribute("aria-label", "Play turns")
    expect(page.locator("#turn-position")).to_have_text("Turn 2 · 2 of 6")
    page.keyboard.press("Home")
    expect(turns.first).to_be_focused()


def check_upload_recovery(page):
    page.locator("#turn-buttons button").nth(1).click()
    expect(page.locator("#turn-position")).to_contain_text("Turn 2")
    page.locator("#new-replay").click()
    file = page.locator("#file")
    file.set_input_files({"name": "oversized.log", "mimeType": "text/plain",
                          "buffer": b"x" * (8 * 1024 * 1024 + 1)})
    page.locator("#analyze").click()
    expect(page.locator("#status.error")).to_contain_text("8 MiB")
    expect(page.locator("#results")).to_be_hidden(timeout=1000)

    # Changing perspective must not resubmit the previous replay.
    page.locator("label").filter(has=page.locator('input[name="side"][value="p2"]')).click()
    expect(page.locator("#setup-disclosure")).to_have_attribute("open", "")
    file.set_input_files(DEMO)
    with page.expect_response(BASE + "/api/review", timeout=60_000) as corrected:
        page.locator("#analyze").click()
    assert corrected.value.json()["result"] == "win"
    expect(page.locator("#status")).to_have_text("Replay analyzed.")
    expect(page.locator("#results")).to_be_visible()
    expect(page.locator("#turn-position")).to_contain_text("Turn 1")
    expect(page.locator('input[name="side"][value="p2"]')).to_be_checked()


def check_replacement_perspective(page):
    """A newly selected file must not inherit the previous review request."""
    page.locator("#new-replay").click()
    replacement = DEMO.with_name("public-demo.log")
    pending = []
    url = BASE + "/api/review"
    page.route(url, lambda route: pending.append(route))
    try:
        page.locator("#file").set_input_files(replacement)
        page.locator("label").filter(has=page.locator('input[name="side"][value="p1"]')).click()
        expect(page.locator("#results")).to_be_hidden(timeout=1000)
        expect(page.locator("#workspace-nav")).to_be_hidden()
        expect(page.locator("#setup-disclosure")).to_have_attribute("open", "")
        assert not pending, "Perspective change submitted the previous replay"
        with page.expect_request(url):
            page.locator("#analyze").click()
        expect(page.locator("#analyze")).to_be_disabled()
        expect(page.locator("#results")).to_be_hidden()
        assert len(pending) == 1
        request = pending[0].request.post_data_json
        assert request["content"] == replacement.read_text() and request["side"] == "p1"
        pending[0].continue_()
        expect(page.locator("#status")).to_have_text("Replay analyzed.", timeout=60_000)
        expect(page.locator("#outcome")).to_have_text("Defeat")
        expect(page.locator("#turn-position")).to_contain_text("Turn 1")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    finally:
        page.unroute(url)


def check_superseded_reads(page):
    """Delay real loopback fetches and reads without changing their payloads."""
    page.locator("#new-replay").click()
    page.evaluate("""() => {
      const send = window.fetch, read = File.prototype.text;
      const hold = (phase, value) => new Promise((resolve, reject) => {
        window.releaseRead = fail => fail ? reject(new Error("late read")) : resolve(value);
        document.body.dataset.held = phase;
      });
      window.reviewPosts = 0;
      window.fetch = async (...args) => {
        if (args[0] === "/api/review") window.reviewPosts++;
        const response = await send(...args);
        if (args[0] !== "/demo.log") return response;
        if (window.delayRead === "fetch") return hold("fetch", response);
        const text = response.text.bind(response);
        response.text = async () => hold("body", await text());
        return response;
      };
      File.prototype.text = async function() { return hold("file", await read.call(this)); };
    }""")
    file = page.locator("#file")
    replacement = DEMO.with_name("public-demo.log")
    for phase in ("fetch", "body", "file"):
        for fail in (False, True):
            page.evaluate("phase => { window.delayRead = phase; delete document.body.dataset.held; }", phase)
            page.locator("#analyze" if phase == "file" else "#demo").click()
            expect(page.locator("body")).to_have_attribute("data-held", phase)
            name = f"{phase}-{fail}.log"
            file.set_input_files({"name": name, "mimeType": "text/plain", "buffer": replacement.read_bytes()})
            page.evaluate("fail => { window.releaseRead(fail); }", fail)
            assert file.evaluate("el => el.files[0]?.name") == name, (phase, fail)
            assert page.evaluate("window.reviewPosts") == 0, (phase, fail)
            assert page.locator("#status").text_content() == "", (phase, fail)
            expect(page.locator("#results")).to_be_hidden()
    page.locator("label").filter(has=page.locator('input[name="side"][value="p2"]')).click()
    assert page.evaluate("window.reviewPosts") == 0

    # A newer demo request supersedes a pending upload even while the file
    # object stays selected. A late file result must not erase its error.
    for fail in (False, True):
        page.evaluate("delete document.body.dataset.held")
        page.locator("#analyze").click()
        expect(page.locator("body")).to_have_attribute("data-held", "file")
        page.evaluate("() => { window.finishFile = window.releaseRead; }")
        page.locator("#demo").click()
        expect(page.locator("body")).to_have_attribute("data-held", "body")
        page.evaluate("window.releaseRead(true)")
        expect(page.locator("#status.error")).to_have_text("Example unavailable.")
        page.evaluate("fail => window.finishFile(fail)", fail)
        expect(page.locator("#status.error")).to_have_text("Example unavailable.")
        assert page.evaluate("window.reviewPosts") == 0


def check_reduced_playback(page):
    idle = page.locator("#idle-motion")
    play = page.locator("#play-turns")
    play.scroll_into_view_if_needed()
    play.focus()
    page.keyboard.press("Enter")
    expect(play).to_have_attribute("aria-label", "Pause turns")
    page.emulate_media(reduced_motion="reduce")
    expect(idle).to_have_text("Idle off", timeout=2000)
    expect(idle).to_have_attribute("aria-pressed", "false")
    expect(idle).to_be_disabled()
    expect(page.locator("#turn-position")).to_contain_text("Playing turn 1")
    assert page.locator("#boards").evaluate("el => el.getAnimations({subtree:true}).length") == 0
    page.keyboard.press("Enter")
    expect(play).to_have_attribute("aria-label", "Play turns")
    page.emulate_media(reduced_motion="no-preference")
    expect(idle).to_be_enabled()
    expect(idle).to_have_text("Idle on")
    page.locator("#turn-buttons button").first.click()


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
            page.locator("#analyze").focus()
            page.keyboard.press("Enter")
        response = uploaded.value
        assert response.status == 200, f"upload returned {response.status}"
        report = response.json()
        assert report.get("mechanics", {}).get("available"), "mechanics unavailable"
        assert report.get("turn_count") == 6 and report.get("result") == "loss"
        assert not report.get("probability_model", {}).get("available"), "unexpected model"
        expect(page.locator("#status")).to_have_text("Replay analyzed.", timeout=60_000)
        expect(page.locator("#results")).to_be_visible()
        expect(page.locator("#format")).to_be_focused()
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

        assert page.locator("#outcome").evaluate(
            "el => getComputedStyle(el).whiteSpace === 'nowrap' && el.scrollWidth <= el.clientWidth + 1"
        ), "outcome badge wrapped or overflowed"
        stage = "compact explanations"
        limit = page.locator("#coach-limit-detail")
        expect(limit).to_be_visible()
        expect(page.locator("#coach-limit")).to_be_hidden()
        limit.locator("summary").click()
        expect(page.locator("#coach-limit")).to_be_visible()
        expect(page.locator("#coach-limit")).to_contain_text("hidden sets and unresolved mechanics")
        limit.locator("summary").click()

        stage = "bare missing-sprite glyph"
        fallback = page.locator("#boards .mon-emblem").first
        expect(fallback).to_have_text("?")
        expect(fallback).to_have_attribute("aria-hidden", "true")
        assert fallback.evaluate("""el => {
            const css = getComputedStyle(el);
            return css.backgroundColor === 'rgba(0, 0, 0, 0)' &&
                   css.borderTopWidth === '0px' && css.boxShadow === 'none' &&
                   getComputedStyle(el, '::before').content === 'none' &&
                   css.textShadow !== 'none';
        }"""), "missing artwork must be a legible glyph with no filled card, circle, or border"

        stage = "stable playback and evidence navigation"
        check_navigation_stability(page)

        stage = "timeline keyboard focus during playback"
        check_timeline_focus(page)

        stage = "reduced motion during playback"
        check_reduced_playback(page)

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
        play.scroll_into_view_if_needed()
        play_top = play.evaluate("el => el.getBoundingClientRect().top + scrollY")
        board_height = page.locator(".board-panel").evaluate(
            "el => el.getBoundingClientRect().height")
        play.click()
        entries = 0
        for _ in range(1800):
            top = play.evaluate("el => el.getBoundingClientRect().top + scrollY")
            current_board_height = page.locator(".board-panel").evaluate(
                "el => el.getBoundingClientRect().height")
            assert abs(top - play_top) <= 1, "playback moved the play control"
            assert abs(current_board_height - board_height) <= 1, "playback changed arena height"
            caption = page.locator("#battle-action").text_content() or ""
            if "entered" in caption:
                entries += 1
                for slot in page.locator("#boards .mon").all():
                    assert slot.locator(".mon-type").count() >= 1, (
                        "playback entry dropped species type labels")
                    assert slot.locator(".mon-dex").count() == 1, (
                        "playback entry dropped the base-stat control")
            if play.get_attribute("aria-label") == "Replay from beginning":
                break
            page.wait_for_timeout(50)
        else:
            raise AssertionError("playback did not reach the final result")
        assert entries >= 1, "synthetic playback never showed a recorded entry"
        expect(play).to_have_attribute("aria-label", "Replay from beginning",
                                       timeout=5_000)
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

        stage = "oversized replay recovery"
        check_upload_recovery(page)
        stage = "replace file and change perspective before submitting"
        check_replacement_perspective(page)
        stage = "ignore superseded demo and upload reads"
        check_superseded_reads(page)

        stage = "browser resource and console errors"
        assert not external_requests, f"Unexpected external requests: {external_requests}"
        assert not errors, f"Browser errors: {errors}"
        print(f"{width}x{height}: browser upload/mechanics, layout, stable navigation, "
              "compact scope, inspector, idle, all six turns, final result and restart passed", flush=True)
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


def check_synthetic_preview(browser):
    """Test-only HTTP loopback emulation of authenticated preview UI.

    This deliberately exercises the actual handler with a synthetic Basic
    credential, not an external endpoint or a claim of real TLS protection.
    External HTTPS Host/Origin configuration is covered by socket tests.
    """
    password = "synthetic-browser-fixture-not-a-deployment-secret"
    token = b"Basic " + base64.b64encode(("review:" + password).encode("ascii"))
    with patch.object(review_web, "analyze", wraps=review_web.analyze) as analyze:
        with review_web.BoundedReviewServer(
            ("127.0.0.1", 0), review_web.handler(None, mechanics=True, staging_auth=token)
        ) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            base = f"http://127.0.0.1:{server.server_port}"
            context = browser.new_context(
                viewport={"width": 390, "height": 844},
                http_credentials={"username": "review", "password": password, "origin": base},
            )
            stage = "automatic example"
            errors, external = [], []

            def restrict(route):
                if route.request.url.startswith(base + "/"):
                    route.continue_()
                else:
                    external.append(route.request.url)
                    route.abort()

            context.route("**/*", restrict)
            page = context.new_page()
            page.set_default_timeout(15_000)
            page.on("pageerror", lambda error: errors.append(str(error)))
            try:
                response = page.goto(base, wait_until="load")
                assert response and response.status == 200
                expect(page.locator("body")).to_have_attribute("data-preview", "synthetic")
                expect(page.locator("#status")).to_have_text(
                    "Synthetic example loaded without your team.", timeout=60_000)
                expect(page.locator("#outcome")).to_have_text("Defeat")
                expect(page.locator("#new-replay")).to_have_text("Example options")
                expect(page.locator("#format")).not_to_be_focused()
                stage = "preview setup"
                page.locator("#new-replay").click()
                expect(page.locator("#preview-privacy")).to_be_visible()
                expect(page.locator("#preview-privacy")).to_contain_text("synthetic example only")
                for selector in ("#upload-privacy", "#file", "#analyze", "#team-panel", "#sprite-files"):
                    expect(page.locator(selector)).to_be_hidden()
                expect(page.locator("#demo")).to_be_visible()
                stage = "example perspective"
                with page.expect_response(lambda r: r.url == base + "/api/review"
                                          and r.request.method == "POST" and r.status == 200,
                                          timeout=60_000):
                    page.locator('input[name="side"][value="p2"]').focus()
                    page.keyboard.press("Space")
                expect(page.locator("#outcome")).to_have_text("Victory", timeout=60_000)
                expect(page.locator("#status")).to_have_text("Synthetic example loaded without your team.")
                expect(page.locator("#format")).to_be_focused()
                page.locator("#new-replay").click()
                with page.expect_response(lambda r: r.url == base + "/api/review"
                                          and r.request.method == "POST" and r.status == 200,
                                          timeout=60_000):
                    page.locator("#demo").focus()
                    page.keyboard.press("Enter")
                expect(page.locator("#status")).to_have_text("Synthetic example loaded without your team.")
                expect(page.locator("#format")).to_be_focused()
                expect(page.locator("#turn-position")).to_have_text("Turn 1 · 1 of 6")
                stage = "preview playback"
                page.locator("#turn-buttons button").last.click()
                expect(page.locator("#turn-position")).to_have_text("Turn 6 · 6 of 6")
                page.locator("#play-turns").click()
                expect(page.locator("#battle-action")).to_have_text("Final result: Victory", timeout=20_000)
                expect(page.locator("#next")).to_be_disabled()

                stage = "reject authenticated non-example requests"
                before = analyze.call_count
                assert before >= 3, "expected auto-demo, perspective and reload analysis"
                auth = {"Authorization": token.decode("ascii")}
                for path, payload in (
                    ("/api/review", {"side":"p1", "format":"log", "content":"synthetic-rejected"}),
                    ("/api/review", {"side":"p1", "format":"log", "content":DEMO.read_text(),
                                     "team":"synthetic-rejected"}),
                    ("/api/team", {"team":"synthetic-rejected"}),
                ):
                    rejected = context.request.post(base + path, data=payload, headers=auth)
                    assert rejected.status == 403
                    assert rejected.json() == {"error":"Synthetic preview only. Use the bundled example."}
                assert analyze.call_count == before, "rejected preview reached analysis"
                assert not errors, f"Preview page errors: {errors}"
                assert not external, f"Unexpected preview external traffic: {external}"
                print("Synthetic authenticated loopback preview: controls, both perspectives, "
                      "reload, final playback and private-input rejection passed", flush=True)
            except Exception:
                print(f"Synthetic preview failed during {stage}; page errors: {errors}", flush=True)
                raise
            finally:
                context.close()
                server.shutdown()
                thread.join()


def recorded_pair_log(explicit_target=True):
    """Synthetic open sheets establish a two-target choice before turn one."""
    own = [("Incineroar", "Fake Out"), ("Rillaboom", "Protect"),
           ("Garchomp", "Dragon Claw"), ("Rotom-Wash", "Hydro Pump"),
           ("Gardevoir", "Moonblast"), ("Talonflame", "Flare Blitz")]
    opponent = [("Arcanine", "Flamethrower"), ("Milotic", "Protect"),
                ("Gengar", "Shadow Ball"), ("Scizor", "Bullet Punch"),
                ("Dragonite", "Dragon Claw"), ("Umbreon", "Foul Play")]

    def sheet(members):
        return "]".join("|".join((species, "", "", "", move, "", "", "", "", "", "50", ""))
                        for species, move in members)

    start = DEMO.read_text(encoding="utf-8").split("|turn|1\n")[0]
    start = start.replace("|start\n", "|showteam|p1|" + sheet(own) +
                          "\n|showteam|p2|" + sheet(opponent) + "\n|start\n")
    target = "|p2b: Milotic" if explicit_target else ""
    return start + f"""|turn|1
|move|p1a: Incineroar|Fake Out{target}
|-damage|p2b: Milotic|89/100
|move|p1b: Rillaboom|Protect|p1b: Rillaboom
|-singleturn|p1b: Rillaboom|Protect
|move|p2a: Arcanine|Flamethrower|p1b: Rillaboom
|-activate|p1b: Rillaboom|move: Protect
|cant|p2b: Milotic|flinch
|win|Example Two
"""


def check_recorded_pair_coaching(browser, width, height):
    """Actual uploaded synthetic replay -> mechanics producer -> rendered coach."""
    context = browser.new_context(viewport={"width": width, "height": height})
    page = context.new_page()
    page.set_default_timeout(15_000)
    errors, external = [], []

    def restrict(route):
        if route.request.url.startswith(BASE + "/"):
            route.continue_()
        else:
            external.append(route.request.url)
            route.abort()

    context.route("**/*", restrict)
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        page.goto(BASE, wait_until="load")
        expect(page.locator("#status")).to_contain_text("Synthetic example loaded without your team",
                                                         timeout=60_000)
        earlier_joint = None
        for explicit in (True, False):
            page.locator("#new-replay").click()
            log = recorded_pair_log(explicit)
            page.locator("#file").set_input_files({
                "name": "synthetic-pair.log", "mimeType": "text/plain",
                "buffer": log.encode("utf-8"),
            })
            with page.expect_response(
                lambda r: r.url == BASE + "/api/review" and r.request.method == "POST",
                timeout=60_000,
            ) as uploaded:
                page.locator("#analyze").click()
            response = uploaded.value
            assert response.status == 200, "synthetic pair upload failed"
            payload = response.json()
            assert payload["mechanics"]["available"]
            turn = payload["turns"][0]
            joint = turn["mechanics"]["joint_scenarios"]
            assert joint["available"] and len(joint["choices"]) == 2
            assert turn["events"][0]["target_slot"] == ("p2b" if explicit else None)
            if explicit:
                earlier_joint = joint
            else:
                assert joint == earlier_joint, "missing current target changed pre-turn scenarios"
            assert {a["target_slot"] for c in joint["choices"] for a in c["your_actions"]
                    if a["move"] == "Fake Out"} == {"p2a", "p2b"}
            assert set.intersection(*(set(r["opponent_choice_id"] for r in c["responses"])
                                      for c in joint["choices"])), "no included shared response"
            expect(page.locator("#status")).to_have_text("Replay analyzed.", timeout=60_000)
            expect(page.locator("#coach-example-section")).to_be_visible()
            title = page.locator("#coach-example-title")
            contrast = page.locator("#coach-contrast")
            question = page.locator("#coach-question")
            expect(question).to_be_visible()
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            if explicit:
                expect(question).not_to_contain_text("Neither pair is confirmed")
                expect(title).to_have_text("Recorded pair vs supported pair")
                expect(page.locator("#coach-example")).to_contain_text(
                    "Shared hypothetical opposing response")
                rows = contrast.locator("li")
                expect(rows).to_have_count(2)
                expect(rows.first).to_contain_text("Incineroar · Fake Out → slot P2B")
                expect(rows.first).to_contain_text("Rillaboom · Protect")
                expect(rows.first).to_contain_text("recorded move/target slots")
                expect(rows.last).to_contain_text("Incineroar · Fake Out → slot P2A")
                expect(rows.last).to_contain_text("included alternative")
                expect(page.locator("#coach-example-scope")).to_be_hidden()
                page.locator("#coach-example-limits summary").click()
                expect(page.locator("#coach-example-scope")).to_be_visible()
                expect(page.locator("#coach-example-scope")).to_contain_text(
                    "Both envelopes are hypothetical, not the actual replay outcome")
            else:
                # Removing one logged target does not erase pre-turn options,
                # but must remove the asserted recorded anchor.
                expect(question).to_contain_text("Neither pair is confirmed as your recorded play.", timeout=2000)
                expect(title).to_have_text("Same-response paired comparison")
                expect(contrast).not_to_contain_text("recorded move/target slots")
        assert not errors and not external, f"pair coaching browser errors: {errors}, {external}"
        print("Recorded-pair coaching: actual synthetic upload and pre-turn shared response, "
              "missing-target fallback passed", flush=True)
    finally:
        context.close()


def main():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            for width, height in ((1440, 900), (390, 844)):
                check_viewport(browser, width, height)
                check_recorded_pair_coaching(browser, width, height)
            check_synthetic_preview(browser)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
