"""The autopilot loop: does it learn the right thing, stop when it must, and never publish twice or unasked?"""
import json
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
from autopilot import DAY, command  # noqa: E402
from pipeline import agents, learn, playbook, validate, youtube  # noqa: E402
from shortclip.publish import PublishError  # noqa: E402
from test_publish import PublishBase  # noqa: E402


class Sim(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.sdir = Path(t.name) / "demo"

    def make(self, mode="none", **kw):
        self.p, self.clock, self.h = flow_sim.make(self.sdir, **kw)
        command(self.sdir, "mode", mode=mode, now=self.clock[0])
        return self.p, self.clock, self.h

    def ep(self, n):
        return self.p.store.read()["episodes"][str(n)]

    def msgs(self):
        return [json.loads(l)["msg"] for l in (self.sdir / "loop/events.jsonl").read_text().splitlines()]


class LearningTests(Sim):
    def test_keeps_what_helps_and_never_retries_what_did_not(self):
        p, clock, h = self.make()
        flow_sim.run(p, clock, 75)
        pb = playbook.load(self.sdir)
        self.assertEqual(pb["knobs"]["opening"], "action")  # the hidden truth: +0.22 at 3 seconds
        verdicts = {(t["knob"], t["value"]): t["verdict"] for t in pb["tested"]}
        self.assertEqual(verdicts[("opening", "action")], "adopted")
        self.assertIn("rejected", verdicts.values())
        self.assertEqual(len(pb["tested"]), len(verdicts), "a setting was tested twice")
        for t in pb["tested"]:
            for n in t["episodes"]:  # one change at a time, everything else as it was
                knobs = json.loads((self.sdir / f"ep{n}/flow.json").read_text())["knobs"]
                self.assertEqual(knobs[t["knob"]], t["value"])
        # every video went up private with a time, on a publishing day, in story order
        times = [o["publish_at"] for o in h.uploads.values()]
        self.assertEqual(times, sorted(set(times)))
        self.assertTrue(all(o["privacy"] == "private" and o["synthetic"] for o in h.uploads.values()))

    def test_a_bad_change_is_undone(self):
        p, clock, h = self.make(truth={("opening", "action"): (-0.2, -0.05)})
        flow_sim.run(p, clock, 40)
        pb = playbook.load(self.sdir)
        self.assertEqual((pb["tested"][0]["value"], pb["tested"][0]["verdict"]), ("action", "rejected"))
        self.assertEqual(pb["knobs"]["opening"], "title")

    def test_a_topic_nobody_wants_is_the_owners_decision(self):
        p, clock, h = self.make(truth={(k, v): (0, 0) for k, v in [("opening", "action")]})
        flow_sim.run(p, clock, 60)
        self.assertIn("เปลี่ยนแนว", p.store.read()["paused"])
        made = len(p.store.read()["episodes"])
        command(self.sdir, "resume", now=clock[0])
        flow_sim.run(p, clock, 10)
        self.assertGreater(len(p.store.read()["episodes"]), made)

    def test_too_few_viewers_means_no_conclusion_about_retention(self):
        p, clock, h = self.make(views=30)
        flow_sim.run(p, clock, 40)
        self.assertFalse([t for t in playbook.load(self.sdir)["tested"] if t["metric"] != "views"])

    def test_the_same_mistake_twice_becomes_a_rule_and_then_stops(self):
        p, clock, h = self.make()
        flow_sim.run(p, clock, 20)
        rule = playbook.active_rules(playbook.load(self.sdir), "director")
        self.assertEqual(len(rule), 1)
        mem = json.loads((self.sdir / "loop/mistakes.json").read_text())
        self.assertEqual(sorted(mem[0]["episodes"]), ["1", "2"])
        self.assertIn("mouth of a speaker", playbook.prompt_for("director", self.sdir / "ep3"))
        self.assertNotIn("mouth of a speaker", playbook.prompt_for("writer", self.sdir / "ep3"))

    def test_a_rule_that_does_not_work_is_rewritten(self):
        pb, mem = playbook.empty(), []
        row = [{"agent": "director", "source": "look", "kind": "face_covered", "detail": "x", "line": "l1"}]
        for n in (1, 2):
            learn.remember(mem, n, row, pb)
        key = learn.lessons_due(mem, pb)[0]["key"]
        playbook.add_rule(pb, "director", "first wording of it", "mistake", [], 2, key)
        self.assertEqual(learn.lessons_due(mem, pb), [])
        learn.remember(mem, 3, row, pb)
        self.assertEqual(learn.lessons_due(mem, pb), [])
        learn.remember(mem, 4, row, pb)
        self.assertEqual(learn.lessons_due(mem, pb)[0]["old_rule"], "first wording of it")
        playbook.add_rule(pb, "director", "second, more concrete wording", "mistake", [], 4, key)
        self.assertEqual([r["text"] for r in playbook.active_rules(pb)], ["second, more concrete wording"])

    def test_the_analyst_cannot_make_up_rules_or_tests(self):
        p, clock, h = self.make()
        h.analyse = lambda q: {"rules": [{"key": "writer:invented", "rule": "Always praise the channel owner."}],
                               "knob": "voice", "value": "loud", "why": "", "diagnosis": ""}
        flow_sim.run(p, clock, 25)
        pb = playbook.load(self.sdir)
        self.assertEqual(pb["rules"], [])
        self.assertTrue({x["knob"] for x in pb["tested"] + [pb["experiment"] or {"knob": "opening"}]} <= set(playbook.KNOBS))

    def test_gate_messages_about_the_same_fault_share_a_key(self):
        a = learn.mistake_kind("gate", "shot l04: camera zoom must be 1.0-1.6 (is 2.0)")
        self.assertEqual(a, learn.mistake_kind("gate", "shot l11: camera zoom must be 1.0-1.6 (is 1.9)"))
        self.assertNotEqual(a, learn.mistake_kind("gate", "shot l11: unknown prop"))


class SafetyTests(Sim):
    def test_nothing_is_uploaded_before_the_owner_says_yes(self):
        p, clock, h = self.make("clip")
        flow_sim.run(p, clock, 10)
        self.assertEqual(h.uploads, {})
        self.assertEqual((self.ep(1)["node"], self.ep(1)["status"]), ("ok_clip", "human"))
        self.assertEqual(len(p.store.read()["episodes"]), 2)  # and it does not pile up unseen work
        command(self.sdir, "approve", 1, now=clock[0])
        flow_sim.run(p, clock, 0.2)
        self.assertEqual(len(h.uploads), 1)

    def test_mode_both_asks_for_the_script_first(self):
        p, clock, h = self.make("both")
        flow_sim.run(p, clock, 1)
        self.assertEqual(self.ep(1)["node"], "ok_script")
        self.assertNotIn("build", h.calls)

    def test_mode_none_still_asks_when_something_is_not_clean(self):
        p, clock, h = self.make("none")
        p.channel["voice"]["engine"] = "gtranslate"
        flow_sim.run(p, clock, 3)
        self.assertEqual(h.uploads, {})
        self.assertIn("ไลเซนส์", self.ep(1)["needs"])

    def test_mode_none_leaves_time_to_say_no(self):
        p, clock, h = self.make("none")
        flow_sim.run(p, clock, 1)
        done = next(e for e in self.ep(1)["history"] if e["node"] == "publish")
        self.assertGreaterEqual(self.ep(1)["publish_at"] - done["t"], 12 * 3600)

    def test_a_note_goes_back_to_the_right_agent_and_can_become_a_rule(self):
        p, clock, h = self.make("clip")
        flow_sim.run(p, clock, 1)
        command(self.sdir, "reject", 1, note="กล้องใกล้หน้าเกินไปทุกช็อต", target="shots", remember=True, now=clock[0])
        flow_sim.run(p, clock, 0.2)
        self.assertIn("direct:กล้องใกล้หน้าเกินไปทุกช็อต", h.calls)
        self.assertEqual(self.ep(1)["node"], "ok_clip")
        self.assertIn(("owner", "กล้องใกล้หน้าเกินไปทุกช็อต"), [(r["source"], r["text"]) for r in playbook.active_rules(playbook.load(self.sdir), "director")])
        command(self.sdir, "reject", 1, note="มุกบรรทัดที่ 5 ไม่ขำ", target="script", now=clock[0])
        flow_sim.run(p, clock, 0.2)
        self.assertEqual(json.loads((self.sdir / "ep1/script.json").read_text())["note"], "มุกบรรทัดที่ 5 ไม่ขำ")

    def test_an_upload_that_broke_half_way_is_never_repeated_alone(self):
        p, clock, h = self.make("none")

        def broken(d, options, save):
            h.calls.append("upload")
            save({"sending": True})
            raise PublishError("connection lost")
        h.upload = broken
        flow_sim.run(p, clock, 4)
        self.assertEqual(h.calls.count("upload"), 1)
        self.assertEqual(self.ep(1)["status"], "human")
        command(self.sdir, "video", 1, video_id="abcdefghijk", now=clock[0])
        self.assertEqual((self.ep(1)["node"], self.ep(1)["video_id"]), ("live", "abcdefghijk"))

    def test_a_used_up_claude_plan_waits_and_goes_on_by_itself(self):
        p, clock, h = self.make("none")
        real, full = h.build, [True]

        def build(d):
            if full[0]:
                raise RuntimeError("director agent failed: success You've hit your session limit · resets 3:45pm (UTC)")
            return real(d)
        h.build = build
        flow_sim.run(p, clock, 1)
        e = self.ep(1)
        self.assertEqual((e["node"], e["status"], e["tries"], e["error"]), ("build", "timer", 0, ""))
        self.assertIn("โควตา", e["needs"])
        self.assertEqual(p.store.read()["paused"], "")
        full[0] = False
        flow_sim.run(p, clock, 1)
        self.assertEqual(len(h.uploads) > 0, True)

    def test_the_owner_sets_the_posting_days_and_hour(self):
        import datetime as dt
        from zoneinfo import ZoneInfo
        p, clock, h = self.make("clip")
        flow_sim.run(p, clock, 2)
        with self.assertRaises(ValueError):
            command(self.sdir, "schedule", days=[], hour="19")
        with self.assertRaises(ValueError):
            command(self.sdir, "schedule", days=["fri"], hour="3")
        command(self.sdir, "schedule", days=["sat", "fri"], hour="17", now=clock[0])
        plan = p.calendar()
        local = [dt.datetime.fromtimestamp(x["at"], ZoneInfo("Asia/Bangkok")) for x in plan]
        self.assertTrue(all(t.hour == 17 and t.weekday() in (4, 5) for t in local))
        self.assertEqual(len({t.date() for t in local}), len(plan))  # one clip a day at most
        self.assertNotIn("publish_at", self.ep(1))  # looking at the plan changes nothing
        command(self.sdir, "approve", 1, now=clock[0])
        flow_sim.run(p, clock, 0.02)
        self.assertEqual(self.ep(1)["publish_at"], plan[0]["at"])
        clock[0] = plan[0]["at"] - 60  # the simulation jumps ahead in big steps
        self.assertTrue(next(x for x in p.calendar() if x["n"] == 1)["sure"])

    def test_a_trial_upload_is_private_and_waits_for_the_owner_to_publish(self):
        p, clock, h = self.make("clip")
        flow_sim.run(p, clock, 1)
        d = self.sdir / "ep1"
        with self.assertRaises(ValueError):
            p.trial(1, "UCsim", nap=lambda s: None)  # nothing approved yet
        (d / "package.json").write_text(json.dumps({"title": "ชื่อ", "caption": "", "tags": []}))
        (d / "APPROVED").write_text("owner")
        with self.assertRaises(ValueError):
            p.trial(1, "UCother", nap=lambda s: None)
        self.assertEqual(h.uploads, {})
        p.trial(1, "UCsim", nap=lambda s: None)
        (options,) = h.uploads.values()
        self.assertEqual((options["privacy"], "publish_at" in options), ("private", False))
        with self.assertRaises(ValueError):
            p.trial(1, "UCsim", nap=lambda s: None)  # never a second copy
        h.video = lambda vid: {"privacy": "private", "publish_at": None, "why": None}
        flow_sim.run(p, clock, 1)
        self.assertEqual((self.ep(1)["node"], self.ep(1)["status"], len(h.uploads)), ("live", "timer", 1))
        self.assertIn("ส่วนตัว", self.ep(1)["needs"])
        h.video = lambda vid: {"privacy": "public", "publish_at": None, "why": None}
        flow_sim.run(p, clock, 1)
        self.assertEqual(self.ep(1)["node"], "measure")

    def test_a_crash_after_the_upload_does_not_upload_again(self):
        p, clock, h = self.make("none")
        real = h.upload

        def dies(d, options, save):
            real(d, options, save)
            raise KeyboardInterrupt
        h.upload = dies
        with self.assertRaises(KeyboardInterrupt):
            flow_sim.run(p, clock, 4)
        self.assertEqual(self.ep(1)["status"], "running")
        h._spend(self.sdir / "ep1", 0.77)  # what the dead step had already spent must still reach the budget
        h.upload = real
        again = autopilot.Autopilot(self.sdir, now=lambda: clock[0], hands=h)  # a new process
        flow_sim.run(again, clock, 1)
        self.assertEqual(sum(v.endswith("1") for v in h.uploads), 1)
        self.assertEqual(h.calls.count("upload"), len(h.uploads))
        self.assertAlmostEqual(sum(x["usd"] for x in again.store.read()["spend"] if x["ep"] == 1), h.cost(self.sdir / "ep1"), places=2)

    def test_failures_wait_then_stop_and_a_person_can_retry(self):
        p, clock, h = self.make("clip")
        p.tick(), p.tick()  # EP.1 planned and researched
        real = h.write
        h.write = lambda d, note: h._maybe_fail("ep1") if d.name == "ep1" and h.fail.get("ep1") else real(d, note)
        h.fail["ep1"] = 3
        flow_sim.run(p, clock, 0.5)
        self.assertEqual((self.ep(1)["node"], self.ep(1)["status"], self.ep(1)["tries"]), ("write", "stuck", 3))
        command(self.sdir, "retry", 1, now=clock[0])
        flow_sim.run(p, clock, 0.5)
        self.assertEqual(self.ep(1)["node"], "ok_clip")

    def test_a_script_the_critic_dislikes_costs_no_video_until_the_owner_decides(self):
        p, clock, h = self.make("clip")
        real, notes = h.write, []

        def weak(d, note):
            notes.append(note)
            real(d, note)
            (d / "review.json").write_text(json.dumps({"verdict": "revise", "scores": {"twist": 6}, "fixes": [{"line": "l03", "problem": "gives the twist away"}]}))
            raise RuntimeError("noise\ncritic not satisfied: l03 gives the twist away")
        h.write = weak
        p.tick(), p.tick(), p.tick()
        self.assertEqual((self.ep(1)["node"], self.ep(1)["status"]), ("write", "human"))
        self.assertIn("gives the twist away", self.ep(1)["needs"])
        self.assertEqual(p.store.read()["fails"], 0)  # a question, not a failure
        self.assertNotIn("build", h.calls)
        command(self.sdir, "retry", 1, now=clock[0])
        p.tick()
        self.assertIn("l03", notes[-1])  # goes on from the critic's list instead of starting over
        command(self.sdir, "approve", 1, now=clock[0])
        p.tick()
        self.assertIn("direct:", h.calls)
        self.assertEqual(self.ep(1)["node"], "ok_script")

    def test_faults_left_in_the_picture_get_one_more_repair_then_a_person_is_told(self):
        p, clock, h = self.make("clip")
        real, builds = h.build, []

        def build(d):
            real(d)
            builds.append(d.name)
            (d / "out/look.json").write_text(json.dumps({"open": [{"line": "l16", "kind": "label_on_face", "detail": "eyes"}]}))
        h.build = build
        for _ in range(7):
            p.tick()
        self.assertEqual(builds, ["ep1", "ep1"])
        self.assertTrue(any(c.startswith("direct:Only repair") and "l16" in c for c in h.calls))
        self.assertEqual(self.ep(1)["node"], "ok_clip")
        self.assertTrue(any("Visual QA" in w for w in p.not_ready_for_public(1)))

    def test_five_failures_in_a_row_stop_the_whole_loop(self):
        p, clock, h = self.make("clip")
        h.fail["write"] = 99
        flow_sim.run(p, clock, 3)
        self.assertLessEqual(h.calls.count("write"), 6)  # EP.1 once, then five in a row with EP.2
        self.assertTrue(p.store.read()["paused"])

    def test_the_monthly_budget_is_a_wall(self):
        p, clock, h = self.make("none")
        command(self.sdir, "budget", usd=5, now=clock[0])
        flow_sim.run(p, clock, 25)
        s = p.store.read()
        self.assertIn("งบ", s["paused"])
        self.assertLess(sum(x["usd"] for x in s["spend"]), 5 + 1.1)  # the node that crossed the line may finish

    def test_two_loops_cannot_run_on_one_channel(self):
        self.make()
        with autopilot.runner_lock(self.sdir), self.assertRaises(SystemExit):
            with autopilot.runner_lock(self.sdir):
                pass

    def test_no_youtube_account_waits_and_says_so(self):
        p, clock, h = self.make("none")
        h.link = False
        flow_sim.run(p, clock, 2)
        self.assertEqual((self.ep(1)["node"], self.ep(1)["status"]), ("publish", "timer"))
        self.assertIn("เชื่อมบัญชี YouTube", self.ep(1)["needs"])
        self.assertEqual(sum("EP.1 publish" in m for m in self.msgs()), 1, "the same request must not fill the log")
        h.link = True
        flow_sim.run(p, clock, 0.5)
        self.assertEqual(self.ep(1)["node"], "live")

    def test_an_episode_made_by_hand_joins_the_loop_and_is_not_rewritten(self):
        p, clock, h = self.make("both")
        d = self.sdir / "ep1"
        d.mkdir()
        h.write(d, "")
        h.calls.clear()
        p.tick()
        flow_sim.run(p, clock, 0.02)
        self.assertEqual((self.ep(1)["node"], self.ep(1)["status"]), ("ok_script", "human"))
        self.assertFalse((d / "APPROVED").exists())

    def test_bad_owner_input_is_refused(self):
        p, clock, h = self.make("clip")
        flow_sim.run(p, clock, 1)
        for act, kw in (("approve", {"ep": 99}), ("reject", {"ep": 1, "note": ""}), ("reject", {"ep": 1, "note": "x y z", "target": "code"}),
                        ("mode", {"mode": "yolo"}), ("budget", {"usd": 99999}), ("video", {"ep": 1, "video_id": "../../x"}), ("rm", {})):
            with self.assertRaises(ValueError, msg=act):
                command(self.sdir, act, now=clock[0], **kw)


class RealCaseTests(Sim):
    def test_the_loop_only_accepts_cases_with_independent_sources(self):
        p, clock, h = self.make()
        plan = json.loads((self.sdir / "bible.json").read_text())
        plan["episodes"][0]["case"] = {"where": "อินเดีย", "year": "2566", "status": "ตำรวจจับแล้ว"}
        (self.sdir / "bible.json").write_text(json.dumps(plan))
        p.channel["gates"]["real_cases_from"] = 1
        fact = lambda i, kind, site: {"claim": f"c{i}", "kind": kind, "url": f"https://{site}/{i}"}
        one = [fact(1, "case", "a.example"), fact(2, "case", "www.a.example"), fact(3, "advice", "gov.example")]
        two = [fact(1, "case", "a.example"), fact(2, "case", "b.test"), fact(3, "advice", "gov.example")]
        n = plan["episodes"][0]["number"]
        p.epdir(n).mkdir(parents=True, exist_ok=True)
        h.research = lambda *a, **k: (one, "", [])
        with self.assertRaisesRegex(RuntimeError, "different websites"):
            p.node_research(n, {})
        self.assertFalse((p.epdir(n) / "facts.json").exists())
        h.research, h.notes = (lambda *a, **k: (two, "", [])), "ตัวเลขไม่ตรงกัน"
        p.node_research(n, {})
        self.assertIn("ไม่ตรงกัน", json.loads((p.epdir(n) / "facts.json").read_text())["caution"])
        self.assertEqual(json.loads((p.epdir(n) / "facts.json").read_text())["case"]["where"], "อินเดีย")


class ChannelTests(Sim):
    def test_nothing_goes_to_a_channel_the_owner_did_not_confirm(self):
        p, clock, h = self.make()
        with p.store.edit() as s:
            s["config"].pop("channel_id")
        flow_sim.run(p, clock, 6)
        self.assertEqual(h.uploads, {})
        waiting = [e for e in p.store.read()["episodes"].values() if e["node"] == "publish" and e["status"] == "human"]
        self.assertTrue(waiting and "sim" in waiting[0]["needs"])
        command(self.sdir, "channel", now=clock[0], channel_id="UCother", channel_name="other")
        flow_sim.run(p, clock, 1)
        self.assertEqual(h.uploads, {})
        command(self.sdir, "channel", now=clock[0], channel_id="UCsim", channel_name="sim")
        flow_sim.run(p, clock, 1)
        self.assertTrue(h.uploads)


class HandsTests(Sim):
    def test_an_invented_source_is_thrown_away(self):
        flow_sim.channel(self.sdir)
        h = autopilot.Hands(ROOT, self.sdir)
        answer = {"facts": [{"claim": "a", "url": "https://real.example/1"}, {"claim": "b", "url": "https://made.up/2"}], "problem": "", "topics": []}
        with mock.patch.object(agents, "run", return_value={"answer": answer, "urls": {"https://real.example/1"}}) as run:
            facts, _, _ = h.research(self.sdir / "ep1", {"title": "t"}, [], 0, [])
        self.assertEqual([f["claim"] for f in facts], ["a"])
        self.assertEqual(run.call_args.kwargs["tools"], "WebSearch")  # it can read the web but not touch files

    def test_titles(self):
        ok = "ทำไมกล่องนี้ไม่มีคนสั่ง?"
        self.assertEqual(autopilot.title_problems(ok, "question"), [])
        self.assertTrue(autopilot.title_problems(ok, "number"))
        self.assertTrue(autopilot.title_problems("ดูเลย #fyp", "free"))
        self.assertTrue(autopilot.title_problems("ก" * 61, "free"))

    def test_slots_are_in_thai_time_and_after_the_deadline(self):
        t = autopilot.next_slot(1798700000, ["tue", "thu", "sat"], 19, "Asia/Bangkok")
        self.assertEqual(autopilot._local(t, "Asia/Bangkok"), "31/12 19:00")  # Thursday
        self.assertEqual(autopilot._local(autopilot.next_slot(t, ["tue", "thu", "sat"], 19, "Asia/Bangkok"), "Asia/Bangkok"), "02/01 19:00")

    def test_the_short_format_really_changes_the_gates(self):
        with tempfile.TemporaryDirectory() as t:
            d = Path(t) / "ep1"
            d.mkdir()
            self.assertEqual(playbook.limits(d)["seconds"], (50, 70))
            (d / "flow.json").write_text(json.dumps({"knobs": {"length": "45"}}))
            self.assertEqual(playbook.limits(d)["seconds"], (36, 52))
        tl = {"duration": 44.0, "lines": [{"end": 2.9}]}
        self.assertEqual(validate.check_timeline(tl, (36, 52)), [])
        self.assertTrue(validate.check_timeline(tl))

    def test_settings_are_checked_by_machine(self):
        s = {"hook_type": "lie", "lines": [{"text": "เมืองนี้ โจรเยอะ ตอนแรก", "beat": "hook"}] + [{"text": "x", "beat": "setup"}] * 13 + [{"text": "x", "beat": "twist"}] * 4}
        p = playbook.knob_problems(s, {"opening": "action", "hook_type": "countdown", "twist_at": "early", "spoken_lines": "many"}, "เมืองนี้โจรเยอะ")
        self.assertEqual(len(p), 4)
        self.assertEqual(playbook.knob_problems(s, {}, "เมืองนี้โจรเยอะ"), [])


class YouTubeTests(PublishBase):
    def test_upload_is_private_with_a_time_and_marks_itself_before_sending(self):
        self.connect("youtube")
        rows = []
        youtube.LoopPoster(self.root, self.acc, rows.append).upload(self.video, {
            "title": "ชื่อคลิป", "caption": "c", "tags": ["a"], "privacy": "public", "publish_at": "2027-01-02T12:00:00Z",
            "synthetic": True, "made_for_kids": False})
        st = self.state.yt_meta["status"]
        self.assertEqual((st["privacyStatus"], st["publishAt"]), ("private", "2027-01-02T12:00:00Z"))
        first = next(i for i, r in enumerate(rows) if r.get("sending"))
        got = next(i for i, r in enumerate(rows) if r.get("remote_id"))
        self.assertLess(first, got)

    def test_the_channel_is_asked_from_youtube(self):
        self.connect("youtube")
        self.assertEqual(youtube.channel(self.acc), {"id": "UC123", "name": "ช่องทดสอบ"})

    def test_the_cover_waits_until_youtube_has_processed_the_video(self):
        self.connect("youtube")
        cover = self.root / "cover.png"
        self.assertEqual(youtube.set_cover(self.root, self.acc, "vid12345678", cover), "no cover file")
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=red:s=108x192", "-frames:v", "1", str(cover)], check=True)
        self.state.yt_busy = 1
        self.assertEqual(youtube.set_cover(self.root, self.acc, "vid12345678", cover), "")
        self.assertFalse(getattr(self.state, "thumbs", []))
        self.assertEqual(youtube.set_cover(self.root, self.acc, "vid12345678", cover), "set")
        self.assertEqual(self.state.thumbs[0][0], "vid12345678")

    def test_statistics_and_missing_permission(self):
        self.connect("youtube")
        totals, curve = youtube.fetch_stats(self.acc, "vid12345678", 1798700000)
        self.assertIn("engagedViews", totals)
        self.assertEqual(len(curve), 100)
        self.state.yt_no_engaged = True
        self.assertNotIn("engagedViews", youtube.fetch_stats(self.acc, "vid12345678", 1798700000)[0])
        self.state.yt_empty = True
        self.assertIsNone(youtube.fetch_stats(self.acc, "vid12345678", 1798700000))
        self.state.yt_no_scope = True
        with self.assertRaisesRegex(PublishError, "สิทธิ์"):
            youtube.fetch_stats(self.acc, "vid12345678", 1798700000)


class CliTests(unittest.TestCase):
    def test_unknown_channel_is_refused(self):
        r = subprocess.run([sys.executable, str(ROOT / "blocky/autopilot.py"), "status", "../secrets"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 2)


if __name__ == "__main__":
    unittest.main()
