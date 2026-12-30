"""The Autopilot page's server side: what it shows, and that its buttons cannot be pointed elsewhere."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "blocky"), str(Path(__file__).parent)]

import flow_sim  # noqa: E402
from autopilot import command, runner_lock  # noqa: E402
from dashboard import blocky_studio as bs  # noqa: E402
from dashboard import flow_page  # noqa: E402


class FlowPageTests(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.dir = Path(t.name)
        p = mock.patch.object(bs, "SERIES", self.dir)
        p.start()
        self.addCleanup(p.stop)
        os.environ["SHORTCLIP_DASH_NOLAUNCH"] = "1"
        self.addCleanup(os.environ.pop, "SHORTCLIP_DASH_NOLAUNCH", None)
        self.p, self.clock, self.h = flow_sim.make(self.dir / "demo")

    def test_a_new_channel_opens_before_the_loop_ever_ran(self):
        st = flow_page.state("demo")
        self.assertEqual((st["episodes"], st["running"], st["playbook"]["rules"]), ([], False, []))
        json.dumps(st)

    def test_waiting_script_results_and_running_state_are_shown(self):
        command(self.p.sdir, "mode", mode="none", now=self.clock[0])
        flow_sim.run(self.p, self.clock, 16)
        command(self.p.sdir, "mode", mode="both", now=self.clock[0])
        flow_sim.run(self.p, self.clock, 8)
        st = flow_page.state("demo")
        self.assertTrue(any(e.get("script") for e in st["episodes"]))
        done = next(e for e in st["episodes"] if e.get("result"))
        self.assertEqual([b["beat"] for b in done["beats"]], ["hook", "setup", "escalate", "twist", "cliff"])
        self.assertFalse(st["running"])
        with runner_lock(self.p.sdir):
            self.assertTrue(flow_page.state("demo")["running"])

    def test_the_studio_knows_which_story_the_loop_works_on(self):
        command(self.p.sdir, "mode", mode="clip", now=self.clock[0])
        flow_sim.run(self.p, self.clock, 1)
        with self.p.store.edit() as s:
            s["episodes"]["2"].update(node="build", status="running")
        (off,) = flow_page.with_loop(bs.list_series())
        self.assertEqual((off["loop"]["on"], off["loop"]["ep"]), (False, None))  # a stopped loop works on nothing
        with runner_lock(self.p.sdir):
            (on,) = flow_page.with_loop(bs.list_series())
        self.assertEqual((on["loop"]["ep"], on["loop"]["step"], on["loop"]["waiting"]), (2, "สร้างคลิป", 1))

    def test_three_covers_are_shown_and_one_can_be_picked(self):
        d = self.p.sdir / "ep1"
        (d / "out").mkdir(parents=True)
        (d / "shots.json").write_text(json.dumps({"shots": [{"line": "l01", "cast": []}]}))
        (d / "cover.json").write_text(json.dumps({"pick": 1, "options": [{"idea": "a", "line": "l01", "text": ["ก"]}] * 3}))
        for i in (1, 2, 3):
            (d / f"out/cover_{i}.png").write_bytes(b"%d" % i)
        with self.p.store.edit() as s:
            s["episodes"]["1"] = {"node": "ok_clip", "status": "human", "tries": 0, "note": "", "history": []}
        self.assertEqual(flow_page.state("demo")["episodes"][0]["covers"]["pick"], 1)
        flow_page.act("demo", "cover", {"ep": "1", "pick": 3})
        self.assertEqual((flow_page.state("demo")["episodes"][0]["covers"]["pick"], (d / "out/cover.png").read_bytes()), (3, b"3"))

    def test_a_started_loop_comes_back_after_a_restart(self):
        with mock.patch.dict(os.environ), mock.patch.object(flow_page.subprocess, "Popen") as popen:
            os.environ.pop("SHORTCLIP_DASH_NOLAUNCH")
            self.assertEqual(flow_page.resume_loops(), [])  # never started: nothing runs, nothing is spent
            flow_page.act("demo", "start", {})
            self.assertEqual(flow_page.resume_loops(), ["demo"])
            self.assertEqual(popen.call_args.args[0][-2:], ["run", "demo"])
            with runner_lock(self.p.sdir):
                self.assertEqual(flow_page.resume_loops(), [])

    def test_the_channel_name_is_shown(self):
        with mock.patch("shortclip.publish.Accounts.status", lambda s: {"youtube": {"connected": True, "account": {"name": "ช่อง"}}}):
            self.assertEqual(flow_page.state("demo")["youtube"]["account"], "ช่อง")

    def test_bad_requests(self):
        for slug in ("../demo", "", "nope"):
            with self.assertRaises(bs.StudioError):
                flow_page.state(slug)
        for what, body in (("learn", {}), ("approve", {"ep": "1"}), ("approve", {"ep": "../1"}), ("mode", {"mode": "x"}), ("budget", {"usd": "abc"})):
            with self.assertRaises(bs.StudioError, msg=what):
                flow_page.act("demo", what, body)
        self.assertTrue(flow_page.act("demo", "start", {})["dry_run"])


if __name__ == "__main__":
    unittest.main()
