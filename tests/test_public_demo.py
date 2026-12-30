"""The public export must ship only the synthetic fixture and static UI."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from src import export_public_demo as demo


def fake_report(payload, model, mechanics=False):
    if model is not None or not mechanics or set(payload) != {"side", "format", "content"}:
        raise AssertionError("unexpected export input")
    if payload["format"] != "log" or payload["content"] != (demo.WEB / "demo.log").read_text():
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
            self.assertEqual((output / "style.css").read_bytes(), (demo.WEB / "style.css").read_bytes())
            index = (output / "index.html").read_text()
            self.assertIn('data-preview="synthetic"', index)
            self.assertIn("Public demo: explore the bundled synthetic battle", index)
            self.assertIn("connect-src 'none'; form-action 'none'", index)
            self.assertIn('id="team-panel" hidden inert', index)
            self.assertIn('class="sprite-panel" hidden inert', index)
            self.assertIn('class="file-field" hidden inert><label for="file">', index)
            self.assertNotIn("Private staging:", index)
            script = (output / "app.js").read_text()
            self.assertIn('"p1":{"perspective":"p1"', script)
            self.assertIn('"p2":{"perspective":"p2"', script)
            self.assertIn("const fetch = async", script)
            self.assertIn("input.content === fixture.log", script)
            self.assertNotIn("window.fetch(", script)
            self.assertNotIn("globalThis.fetch(", script)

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
        for changed in [index.replace("<body>", "<body class='new'>"), index + "<body>"]:
            with self.subTest(changed=changed[-10:]):
                with self.assertRaises(ValueError):
                    demo.public_html(changed)


if __name__ == "__main__":
    unittest.main()
