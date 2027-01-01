"""Build a password-free, offline-capable replay demo from public source only.

The browser receives a fixed synthetic report for each perspective. Neither
model files nor the server, arbitrary uploads, or artwork packs are exported.
"""
import argparse
import json
import shutil
from pathlib import Path

from src.review_web import WEB, analyze

# Only these files may be published. Do not copy the web directory wholesale.
OUTPUT_FILES = frozenset({"index.html", "app.js", "style.css", "forest-arena.webp"})
CSP = (
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; "
    "connect-src 'none'; form-action 'none'; base-uri 'none'; "
    "object-src 'none'; frame-src 'none'; worker-src 'none'"
)
NOTICE = (
    "Public demo: explore the bundled synthetic battle in either perspective. "
    "No replay or team uploads, local artwork, or win probability estimates are available. "
    "All analysis shown is precomputed from the example."
)
# A lexical fetch adapter is deliberately narrower than the normal API. It
# cannot call network fetch, read arbitrary files, or return a different log.
# Keep the existing app unchanged: synthetic mode already hides private input
# controls, and release improvements automatically appear in the next export.
ADAPTER = """
// A shorter turn can otherwise clamp scrollY after reading the opening
// comparison. Keep just enough document height to hold the current view.
const holdViewport = () => {
  document.body.style.minHeight = scrollY > 0 ? Math.ceil(scrollY + innerHeight) + "px" : "";
};
const navigation = document.querySelector(".turn-nav");
navigation.addEventListener("click", holdViewport, true);
navigation.addEventListener("keydown", holdViewport, true);
window.addEventListener("resize", () => { document.body.style.minHeight = ""; });
// Release the temporary space as the reader scrolls back up.
window.addEventListener("scroll", () => {
  if (Math.ceil(scrollY + innerHeight) < parseFloat(document.body.style.minHeight)) holdViewport();
}, {passive: true});
const fetch = async (path, options = {}) => {
  const reply = (value, status = 200) => new Response(JSON.stringify(value), {
    status, headers: {"Content-Type": "application/json"}
  });
  if ((options.method || "GET") === "GET") {
    if (path === "/demo.log") return new Response(fixture.log);
    if (path === "/api/sprites") return reply({front: [], back: [], icon: []});
  }
  if (path === "/api/review" && options.method === "POST") {
    try {
      const input = JSON.parse(options.body);
      if (input && Object.keys(input).sort().join(",") === "content,format,side" &&
          input.format === "log" && input.content === fixture.log &&
          ["p1", "p2"].includes(input.side)) {
        return reply(fixture.reports[input.side]);
      }
    } catch (_) {}
  }
  return reply({error: "Public demo: use the bundled example only."}, 403);
};
"""


def replace_once(text, old, new):
    """Fail closed if a required shared HTML or CSS marker changes."""
    if text.count(old) != 1:
        raise ValueError(f"Expected exactly one public demo marker: {old}")
    return text.replace(old, new, 1)


def public_html(source: str) -> str:
    for old, new in [
        ("<head>", f'<head>\n<meta http-equiv="Content-Security-Policy" content="{CSP}">\n'
                  '<meta name="referrer" content="no-referrer">'),
        ("<body>", '<body data-preview="synthetic">'),
        ('href="/style.css"', 'href="style.css"'),
        ('src="/app.js"', 'src="app.js"'),
        ("VGC Strategist | Replay Review", "VGC Strategist | Public Demo"),
        ('<span class="topbar-title" aria-hidden="true">Replay review</span>',
         '<span class="topbar-title" aria-hidden="true">Public demo</span>'),
        ("Post-battle review</div>", "Public synthetic demo</div>"),
        ("Replay analysis on the review server</footer>",
         "Precomputed synthetic replay · runs in your browser</footer>"),
        ("Private staging: bundled synthetic example only. Real replay uploads, team imports and local artwork are unavailable here.", NOTICE),
        ('<p class="hint" id="upload-privacy">', '<p class="hint" id="upload-privacy" hidden inert>'),
        ('<div class="file-field"><label for="file">', '<div class="file-field" hidden inert><label for="file">'),
        ('id="analyze" type="submit"', 'id="analyze" type="submit" hidden inert'),
        ('<details class="team-panel" id="team-panel">', '<details class="team-panel" id="team-panel" hidden inert>'),
        ('<details class="sprite-panel">', '<details class="sprite-panel" hidden inert>'),
    ]:
        source = replace_once(source, old, new)
    return source


def build(output: Path) -> None:
    """Create exactly four static files in a new (or existing empty) folder."""
    output = Path(output)
    if output.is_symlink() or (output.exists() and (not output.is_dir() or any(output.iterdir()))):
        raise ValueError("Choose a new or empty output directory; existing files will not be overwritten.")

    # The fixture is generated exclusively from the repository's synthetic
    # public-demo.log, never an environment variable, user-supplied input or dataset.
    log = (WEB / "public-demo.log").read_text(encoding="utf-8")
    reports = {}
    for side in ("p1", "p2"):
        report = analyze({"side": side, "format": "log", "content": log}, None, mechanics=True)
        if not report["mechanics"]["available"]:
            raise ValueError("Public demo requires the pinned calculator: npm ci --prefix mechanics")
        if report["probability_model"]["available"]:
            raise ValueError("Public demo must not contain model predictions.")
        report["probability_model"]["reason"] = "Win probability estimates are not included in this public synthetic demo."
        reports[side] = report

    index = public_html((WEB / "index.html").read_text(encoding="utf-8"))
    # Relative asset URLs allow both an origin root and a project subpath.
    # Only this export changes; the private web server keeps its original paths.
    style = replace_once((WEB / "style.css").read_text(encoding="utf-8"),
                         'url("/forest-arena.webp")', 'url("forest-arena.webp")')
    data = json.dumps({"log": log, "reports": reports}, ensure_ascii=True, separators=(",", ":"), allow_nan=False)
    app = (
        '(() => {\n"use strict";\nconst fixture = ' + data + ";\n"
        + ADAPTER + "\n"
        + (WEB / "app.js").read_text(encoding="utf-8")
        + "\n})();\n"
    )
    # All source and reports have passed the acceptance checks before writing.
    output.mkdir(parents=True, exist_ok=True)
    (output / "index.html").write_text(index, encoding="utf-8")
    (output / "app.js").write_text(app, encoding="utf-8")
    (output / "style.css").write_text(style, encoding="utf-8")
    shutil.copyfile(WEB / "forest-arena.webp", output / "forest-arena.webp")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="New/empty static hosting output directory")
    args = parser.parse_args()
    build(args.output)
    print(f"Public synthetic demo: {args.output} ({len(OUTPUT_FILES)} static files)")


if __name__ == "__main__":
    main()
