"""Covers: a plan the renderer can trust, an agent that sees its own work, and an owner who can choose."""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "blocky"), str(Path(__file__).parent)]

import autopilot  # noqa: E402
import flow_sim  # noqa: E402
from pipeline import agents, covers  # noqa: E402
from pipeline.events import Events  # noqa: E402

SHOTS = {"shots": [{"line": "l01", "cam": {"from": [0, 1, 3], "look": [0, 1, 0]}, "cast": [{"id": "ch4", "pos": [0, 0, 0]}]}]}


def plan(**kw):
    o = {"idea": "x", "line": "l01", "at": 0.5, "text": ["ใครส่ง", "กล่องนี้?"], "sticker": "19 บาท", "tone": "red", "cast": {"ch4": {"mood": "smug"}},
         "cam": {"from": [0, 1.5, 2], "look": [0, 1.4, 0], "fov": 50}}
    return {"pick": 1, "options": [{**o, **kw}, dict(o), dict(o)]}


class CoverTests(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.ep = Path(t.name) / "ser/ep1"
        (self.ep / "out").mkdir(parents=True)
        (self.ep / "shots.json").write_text(json.dumps(SHOTS))
        self.renders = 0

    def render(self, d):
        self.renders += 1
        for i, c in enumerate(("red", "green", "blue"), 1):
            subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", f"color={c}:s=108x192", "-frames:v", "1", str(d / f"out/cover_{i}.png")], check=True)
        shutil.copyfile(d / "out/cover_1.png", d / "out/cover.png")
        (d / "out/cover_audit.json").write_text(json.dumps({"1": ["the face of ch4 is covered"], "2": [], "3": []}))

    def agent(self, *plans):
        todo = list(plans)
        self.tasks = []

        def run(ev, stage, skill, task, epdir, purse, **kw):
            self.tasks.append(task)
            (epdir / "cover.json").write_text(json.dumps(todo.pop(0)))
        return mock.patch.object(agents, "run", run)

    def test_what_the_renderer_would_choke_on_is_refused(self):
        self.assertEqual(covers.problems(plan(), SHOTS), [])
        for bad in ({"line": "l99"}, {"text": []}, {"text": ["ยาวเกินไปมากจนอ่านไม่ออกเลย"]}, {"tone": "mud"}, {"cast": {"ch9": {}}}, {"cast": {"ch4": {"mood": "evil"}}},
                    {"cast": {"ch4": {"pos": [0, 0, 0]}}}, {"cam": {"from": [0, 0, 0]}}, {"cam": {"from": [1, 1, 1], "look": [1, 1, 1]}}, {"low": True}, {"at": -1}, {"focus": "ch4"}, {"cam": None, "focus": "ch9"}, {"size": 5}, {"html": "<b>"}):
            self.assertTrue(covers.problems(plan(**bad), SHOTS), bad)
        self.assertTrue(covers.problems({"pick": 1, "options": []}, SHOTS))
        self.assertEqual(covers.width("กล่องนี้?"), 6)

    def test_agent_sees_the_result_and_never_leads_with_a_faulty_cover(self):
        with self.agent(plan(), plan()):
            covers.design(self.ep, Events(self.ep), self.render)
        self.assertEqual(self.renders, 2)
        self.assertIn("cover_sheet.jpg", self.tasks[1])
        self.assertIn("option 1: the face of ch4 is covered", self.tasks[1])
        self.assertEqual(json.loads((self.ep / "cover.json").read_text())["pick"], 2)
        self.assertEqual((self.ep / "out/cover.png").read_bytes(), (self.ep / "out/cover_2.png").read_bytes())

    def test_a_failed_design_leaves_the_old_covers(self):
        with self.agent(plan(line="l99"), plan(line="l99")), self.assertRaises(agents.AgentError):
            covers.design(self.ep, Events(self.ep), self.render)
        self.assertFalse((self.ep / "cover.json").exists())

    def test_owner_picks_until_it_is_on_youtube(self):
        self.render(self.ep)
        (self.ep / "cover.json").write_text(json.dumps(plan()))
        store = autopilot.Store(self.ep.parent)
        with store.edit() as s:
            s["episodes"]["1"] = {"node": "ok_clip", "status": "human"}
        autopilot.command(self.ep.parent, "cover", 1, pick=3)
        self.assertEqual((self.ep / "out/cover.png").read_bytes(), (self.ep / "out/cover_3.png").read_bytes())
        with self.assertRaises(ValueError):
            autopilot.command(self.ep.parent, "cover", 1, pick=4)
        with store.edit() as s:
            s["episodes"]["1"]["thumb"] = "set"
        with self.assertRaises(ValueError):
            autopilot.command(self.ep.parent, "cover", 1, pick=1)

    def test_the_loop_keeps_covers_the_owner_already_has(self):
        pilot, _, hands = flow_sim.make(self.ep.parents[1] / "sim")
        d = pilot.epdir(1)
        (d / "out").mkdir(parents=True)
        hands.write(d, "")
        (d / "shots.json").write_text(json.dumps(SHOTS))
        e = {"node": "package", "status": "ready", "knobs": {}, "history": []}
        with pilot.store.edit() as s:
            s["episodes"]["1"] = e
        (d / "cover.json").write_text(json.dumps(plan()))
        pilot.node_package(1, e)
        self.assertNotIn("cover", hands.calls)
        (d / "cover.json").unlink()
        pilot.node_package(1, e)
        self.assertIn("cover", hands.calls)
        (d / "cover.json").write_text(json.dumps(plan()))
        pilot.node_write(1, {**e, "note": "new story"})
        self.assertFalse((d / "cover.json").exists())  # a new script needs new covers

    def test_a_plan_for_old_shots_is_not_used(self):
        (self.ep / "cover.json").write_text(json.dumps(plan()))
        self.assertTrue(covers.load(self.ep))
        (self.ep / "shots.json").write_text(json.dumps({"shots": [{**SHOTS["shots"][0], "line": "l02"}]}))
        self.assertIsNone(covers.load(self.ep))


if __name__ == "__main__":
    unittest.main()
