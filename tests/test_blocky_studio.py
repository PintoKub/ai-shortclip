"""Blocky Studio (dashboard): reads episode state and events, refuses unsafe paths and actions."""
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from dashboard import blocky_studio as bs  # noqa: E402


class StudioTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.old = bs.SERIES
        bs.SERIES = self.tmp
        src = ROOT / "blocky/series/huss-town"
        dst = self.tmp / "huss-town"
        (dst / "ep1").mkdir(parents=True)
        for f in ("bible.json", "channel.json"):
            shutil.copy(src / f, dst / f)
        for f in ("script.json", "shots.json"):
            shutil.copy(src / "ep1" / f, dst / "ep1" / f)
        self.ep = dst / "ep1"
        os.environ["SHORTCLIP_DASH_NOLAUNCH"] = "1"

    def tearDown(self):
        bs.SERIES = self.old
        os.environ.pop("SHORTCLIP_DASH_NOLAUNCH", None)
        shutil.rmtree(self.tmp)

    def test_lists_series_episodes_and_plan(self):
        s = bs.list_series()[0]
        self.assertEqual(s["slug"], "huss-town")
        self.assertEqual(s["episodes"][0]["status"], "draft")
        self.assertEqual(len(s["plan"]), 6)

    def test_events_start_at_latest_run_and_follow_offset(self):
        out = self.ep / "out"; out.mkdir()
        lines = [{"t": 1, "kind": "run_start", "cmd": "old"}, {"t": 2, "kind": "log", "msg": "old"},
                 {"t": 3, "kind": "run_start", "cmd": "build"}, {"t": 4, "kind": "stage_start", "stage": "voice"}]
        (out / "events.jsonl").write_text("".join(json.dumps(x) + "\n" for x in lines))
        r = bs.events("huss-town", 1)
        self.assertEqual([e["cmd"] for e in r["events"] if e["kind"] == "run_start"], ["build"])
        with (out / "events.jsonl").open("a") as f:
            f.write(json.dumps({"t": 5, "kind": "log", "msg": "new"}) + "\n")
        r2 = bs.events("huss-town", 1, r["offset"])
        self.assertEqual([e["msg"] for e in r2["events"]], ["new"])

    def test_build_needs_known_stage_and_launches(self):
        with self.assertRaises(bs.StudioError):
            bs.action("huss-town", 1, "build", {"only": "rm -rf"})
        self.assertTrue(bs.action("huss-town", 1, "build", {"only": "snap"})["ok"])

    def test_rejects_bad_names_and_path_escape(self):
        for slug in ("../etc", "Huss", ""):
            with self.assertRaises(bs.StudioError):
                bs.epdir(slug, 1)
        (self.ep / "out").mkdir()
        (self.ep / "out/x.png").write_bytes(b"png")
        self.assertTrue(bs.file_path("huss-town", 1, "x.png").is_file())
        for bad in ("../script.json", "../../channel.json", "/etc/passwd", "x.txt"):
            with self.assertRaises(bs.StudioError):
                bs.file_path("huss-town", 1, bad)

    def test_new_refuses_to_overwrite_existing_script(self):
        with self.assertRaises(bs.StudioError):
            bs.action("huss-town", 1, "new", {"idea": "x"})


if __name__ == "__main__":
    unittest.main()
