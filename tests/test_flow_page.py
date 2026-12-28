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
