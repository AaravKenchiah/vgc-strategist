"""The public export must ship only the synthetic fixture and static UI."""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from src import export_public_demo as demo


def fake_report(payload, model, mechanics=False):
    if model is not None or not mechanics or set(payload) != {"side", "format", "content"}:
        raise AssertionError("unexpected export input")
    if payload["format"] != "log" or payload["content"] != (demo.WEB / "public-demo.log").read_text():
        raise AssertionError("only the bundled synthetic log may be analyzed")
    return {"perspective": payload["side"], "mechanics": {"available": True},
            "probability_model": {"available": False}}


class PublicDemoTests(unittest.TestCase):
    def test_export_is_allowlisted_and_uses_only_bundled_fixture(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "static"
            with patch.object(demo, "analyze", side_effect=fake_report) as analyze:
                demo.build(output)
            self.assertEqual([call.args[0]["side"] for call in analyze.call_args_list], ["p1", "p2"])
            self.assertEqual(set(p.name for p in output.iterdir()), demo.OUTPUT_FILES)
            self.assertEqual((output / "forest-arena.webp").read_bytes(), (demo.WEB / "forest-arena.webp").read_bytes())
            original_style = (demo.WEB / "style.css").read_text()
            self.assertEqual((output / "style.css").read_text(),
                             original_style.replace('url("/forest-arena.webp")', 'url("forest-arena.webp")'))
            index = (output / "index.html").read_text()
            self.assertIn('data-preview="synthetic"', index)
            self.assertIn('href="style.css"', index)
            self.assertIn('src="app.js"', index)
            self.assertNotIn('href="/style.css"', index)
            self.assertNotIn('src="/app.js"', index)
            self.assertIn("Public demo: explore the bundled synthetic battle", index)
            self.assertIn("connect-src 'none'; form-action 'none'", index)
            self.assertIn('id="team-panel" hidden inert', index)
            self.assertIn('class="sprite-panel" hidden inert', index)
            self.assertIn('class="file-field" hidden inert><label for="file">', index)
            self.assertNotIn("Private staging:", index)
            self.assertIn("<footer>Independent educational project · Completed battles only · "
                          "Precomputed synthetic replay · runs in your browser</footer>", index)
            self.assertNotIn("Replay analysis on the review server", index)
            fixture = (output / "fixture.js").read_text()
            script = (output / "app.js").read_text()
            self.assertIn('"p1":{"perspective":"p1"', fixture)
            self.assertIn('"p2":{"perspective":"p2"', fixture)
            self.assertIn("const fetch = async", script)
            self.assertIn("input.content === fixture.log", script)
            self.assertNotIn("window.fetch(", script)
            self.assertNotIn("globalThis.fetch(", script)

    @unittest.skipUnless(os.getenv("VGC_TEST_MECHANICS") == "1", "requires pinned calculator")
    def test_static_pair_is_reproducible_and_independent_of_turn_one_events(self):
        with tempfile.TemporaryDirectory() as tmp:
            first, second = Path(tmp) / "first", Path(tmp) / "second"
            demo.build(first)
            demo.build(second)
            files = {"app.js", "fixture.js", "index.html", "style.css", "forest-arena.webp"}
            for directory in (first, second):
                self.assertEqual({p.name for p in directory.iterdir()}, files)
            for name in files:
                self.assertEqual((first / name).read_bytes(), (second / name).read_bytes(), name)
            script = (first / "fixture.js").read_text()
            fixture = json.loads(script.removeprefix("const syntheticReplay = ").removesuffix(";\n"))
            prefix = fixture["log"].split("|turn|1\n")[0] + "|turn|1\n|win|Example One\n"
            for side in ("p1", "p2"):
                report = fixture["reports"][side]
                self.assertEqual(report["turn_count"], 6)
                joint = report["turns"][0]["mechanics"]["joint_scenarios"]
                self.assertTrue(joint["available"])
                self.assertEqual(joint["mode"], "replay-neutral-joint-v1")
                self.assertTrue(joint["same_response_comparisons"])
                earlier = demo.analyze({"side": side, "format": "log", "content": prefix}, None, mechanics=True)
                self.assertEqual(joint, earlier["turns"][0]["mechanics"]["joint_scenarios"])
                bounds = {}
                for choice in joint["choices"]:
                    move = choice["your_actions"][0]
                    reply = choice["responses"][0]
                    self.assertEqual(reply["opponent_actions"], joint["choices"][0]["responses"][0]["opponent_actions"])
                    hp = reply["hp_exchange"]
                    bounds[move["move"], move["target_slot"]] = (hp["min"], hp["max"])
                if side == "p1":
                    self.assertEqual(bounds, {("Fake Out", "p2a"): (21, 37), ("Fake Out", "p2b"): (-64, 3)})
                else:
                    self.assertEqual(bounds["Flamethrower", "p1b"], (-37, -21))
                    self.assertEqual(bounds["Extreme Speed", "p1a"], (-37, -21))

    def test_export_refuses_existing_nonempty_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp)
            marker = output / "untouched"
            marker.write_text("safe")
            with patch.object(demo, "analyze") as analyze:
                with self.assertRaises(ValueError):
                    demo.build(output)
            analyze.assert_not_called()
            self.assertEqual(marker.read_text(), "safe")
            self.assertEqual(set(output.iterdir()), {marker})

    def test_export_refuses_symlink(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "real"
            target.mkdir()
            output = Path(tmp) / "link"
            output.symlink_to(target, target_is_directory=True)
            with patch.object(demo, "analyze") as analyze:
                with self.assertRaises(ValueError):
                    demo.build(output)
            analyze.assert_not_called()
            self.assertEqual(list(target.iterdir()), [])

    def test_export_fails_closed_on_model_or_calculator_violation(self):
        for mechanics, model in [(False, False), (True, True)]:
            with self.subTest(mechanics=mechanics, model=model), tempfile.TemporaryDirectory() as tmp:
                output = Path(tmp) / "static"
                with patch.object(demo, "analyze", return_value={
                    "mechanics": {"available": mechanics}, "probability_model": {"available": model}
                }):
                    with self.assertRaises(ValueError):
                        demo.build(output)
                self.assertFalse(output.exists())

    def test_export_refuses_ambiguous_or_missing_ui_marker(self):
        index = (demo.WEB / "index.html").read_text()
        for changed in [index.replace("<body>", "<body class='new'>"), index + "<body>",
                        index.replace('href="/style.css"', 'href="different.css"'),
                        index.replace('src="/app.js"', 'src="different.js"')]:
            with self.subTest(changed=changed[-10:]):
                with self.assertRaises(ValueError):
                    demo.public_html(changed)

    def test_export_refuses_ambiguous_or_missing_forest_css_marker(self):
        style = (demo.WEB / "style.css").read_text()
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "static"
            for changed in [style.replace('url("/forest-arena.webp")', 'url("changed.webp")'),
                            style + 'url("/forest-arena.webp")']:
                with self.subTest(changed=changed[-30:]):
                    web = Path(tmp) / "web"
                    web.mkdir(exist_ok=True)
                    for name in ("index.html", "public-demo.log", "app.js", "forest-arena.webp"):
                        (web / name).write_bytes((demo.WEB / name).read_bytes())
                    (web / "style.css").write_text(changed)
                    with patch.object(demo, "WEB", web), patch.object(demo, "analyze", side_effect=fake_report):
                        with self.assertRaises(ValueError):
                            demo.build(output)
                    self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
