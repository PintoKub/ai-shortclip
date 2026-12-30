"""Blocky agents and channel rules: everything here is free (no Claude call, no browser)."""
import copy
import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "blocky"))

from pipeline import agents, audio, timeline, validate  # noqa: E402

OLD = ROOT / "blocky/series/huss-town/ep1"
SCAM = ROOT / "blocky/series/scam-pilot"
REAL = ROOT / "blocky/series/scam-town"
VOCAB = json.loads((ROOT / "blocky/vocab.json").read_text())
CHANNEL = json.loads((SCAM / "channel.json").read_text())
REAL_CHANNEL = json.loads((REAL / "channel.json").read_text())
FACTS = json.loads((SCAM / "ep1/facts.json").read_text())


def old():
    return json.loads((OLD / "script.json").read_text()), json.loads((OLD / "shots.json").read_text())


def scam():
    """The old episode dressed as a scam episode that satisfies every channel rule."""
    script, shots = old()
    script["lines"][3]["facts"] = ["f1"]
    shots["shots"][5]["props"] = [{"id": "blackhat", "pos": [1, 0, 1], "hidden": True}]
    shots["shots"][-1]["text_style"] = "flag"
    return script, shots


class VocabularyTests(unittest.TestCase):
    def test_every_word_is_implemented_by_the_engine_or_the_mixer(self):
        engine = "".join((ROOT / "blocky/engine" / f).read_text() for f in ("blocky.js", "sets.js", "props.js", "phone.js"))
        mixer = (ROOT / "blocky/pipeline/audio.py").read_text()
        for key in ("act", "mood", "fx", "text_style", "set", "light", "hold", "prop", "phone_app", "crowd"):
            for word in VOCAB[key]:
                if word in ("neutral", "idle", "town", "party", "speaker_pulse"):  # the defaults / the beat marker
                    continue
                self.assertRegex(engine, rf"\b{re.escape(word)}\b", f"{key} {word} is accepted but never drawn")
        for cue in VOCAB["music"]:
            if cue != "silence":
                self.assertIn(cue, mixer, f"music cue {cue} is never played")

    def test_gate_reads_the_vocabulary(self):
        self.assertEqual(validate.ACTS, set(VOCAB["act"]))
        self.assertIn("handover", validate.ACTS)


class RealCaseTests(unittest.TestCase):
    FACTS = {"case": {"where": "อินเดีย", "year": "2566"}, "facts": [
        {"id": "f1", "kind": "case", "claim": "a", "url": "https://www.news.example.co.uk/1"}, {"id": "f2", "kind": "case", "claim": "b", "url": "https://police.example.in/2"},
        {"id": "f3", "kind": "advice", "claim": "c", "url": "https://gov.example.th/3"}]}

    def problems(self, facts=None, early=("f1",), late=("f2", "f3"), channel=REAL_CHANNEL):
        script, shots = scam()
        for l in script["lines"]:
            l.pop("facts", None)
        script["lines"][3]["facts"], script["lines"][-2]["facts"] = list(early), list(late)
        return " | ".join(validate.channel_rules(script, shots, channel, facts or self.FACTS))

    def test_a_told_and_sourced_case_passes(self):
        self.assertEqual(self.problems(), "")

    def test_two_pages_of_one_website_are_one_source(self):
        facts = copy.deepcopy(self.FACTS)
        facts["facts"][1]["url"] = "https://sport.example.co.uk/2"
        self.assertIn("2 different websites", self.problems(facts))
        self.assertEqual(validate.site("https://www.bbc.co.uk/a"), "bbc.co.uk")
        self.assertNotEqual(validate.site("https://www.thaipbs.or.th/a"), validate.site("https://www.prd.go.th/a"))

    def test_viewers_learn_early_that_it_is_real_and_what_to_do(self):
        self.assertIn("hook or setup", self.problems(early=("f3",), late=("f1", "f2")))
        self.assertIn("kind advice", self.problems(late=("f2",)))
        self.assertIn("where and year", self.problems({**self.FACTS, "case": {}}))

    def test_other_channels_keep_their_own_rules(self):
        self.assertEqual(self.problems(facts=FACTS, late=("f2",), channel=CHANNEL), "")

    def test_a_real_case_shows_no_made_up_balance(self):
        bank = {"app": "bank", "title": "บัญชี", "from": 1000, "to": 1866}
        self.assertEqual(len(validate.bank_problems({"shots": [{"line": "l08", "phone": bank}]})), 1)
        full = {**bank, "unit": "รูปี", "label": "ได้คืน", "row": "กำไร 866 รูปี"}
        self.assertEqual(validate.bank_problems({"shots": [{"line": "l08", "phone": full}, {"line": "l09"}]}), [])

    def test_every_story_stands_alone(self):
        script, show = scam()[0], REAL_CHANNEL["channel"]
        script.update(title=f"{show} : ห้าดาวหมดตัว", title_options=["ก", "ข", "ค"], end_tease="คุณจะเชื่อไหม")
        script["lines"][0]["on_screen"] = ""
        script["lines"][0]["text"], script["lines"][-1]["text"] = f"{show} ห้าดาวหมดตัว", "หน้าตาแบบนี้ คุณจะเชื่อไหม"
        self.assertEqual(validate.standalone_problems(script, show), [])
        for where, text in (("title", f"{show} EP.3 : ห้าดาว"), ("end_tease", "ตอนหน้าใครโดน")):
            self.assertTrue(validate.standalone_problems({**script, where: text}, show), text)
        script["lines"][-1]["text"] = "คดีหน้า หอเหล็กจะขายสองรอบได้ยังไง"
        self.assertIn("another episode", validate.standalone_problems(script, show)[0])

    def test_every_planned_case_can_be_looked_up(self):
        bible = json.loads((REAL / "bible.json").read_text())
        for e in bible["episodes"]:
            self.assertTrue(e["case"]["where"] and e["case"]["year"] and e["case"]["status"], e["title"])
            self.assertGreaterEqual(len({validate.site(u) for u in e["case"]["sources"]}), 2, e["title"])


class ChannelRuleTests(unittest.TestCase):
    def problems(self, script, shots, facts=FACTS):
        return " | ".join(validate.channel_rules(script, shots, CHANNEL, facts))

    def test_complete_episode_passes(self):
        self.assertEqual(self.problems(*scam()), "")

    def test_claims_need_a_source(self):
        script, shots = scam()
        script["lines"][3]["facts"] = ["f99"]
        self.assertIn("no source", self.problems(script, shots))
        self.assertIn("at least 2 facts", self.problems(*scam(), facts=None))

    def test_hat_is_planted_once_and_before_the_twist(self):
        script, shots = scam()
        shots["shots"][6]["props"] = copy.deepcopy(shots["shots"][5]["props"])
        self.assertIn("exactly one", self.problems(script, shots))
        script, shots = scam()
        shots["shots"][-1]["props"] = shots["shots"][5].pop("props")
        self.assertIn("before the twist", self.problems(script, shots))

    def test_warning_card_is_required(self):
        script, shots = scam()
        shots["shots"][-1]["text_style"] = "pop"
        self.assertIn("flag", self.problems(script, shots))

    def test_phone_never_shows_a_possible_real_address(self):
        phone = {"app": "sms", "title": "ขนส่งด่วน", "msgs": [{"from": "them", "text": "กด parcel-pay.com"}]}
        self.assertTrue(any(".example" in p for p in validate._phone(phone)))
        phone["msgs"][0]["text"] = "กด parcel-pay.example"
        self.assertEqual(validate._phone(phone), [])

    def test_script_can_be_checked_before_shots_exist(self):
        script, _ = old()
        self.assertEqual(validate.check(script, None, "huss-town", 1), [])


class TimelineTests(unittest.TestCase):
    def build(self, channel):
        script, shots = old()
        script["lines"][4]["voice"] = "crook"
        return timeline.build(script, shots, {l["id"]: 2.5 for l in script["lines"]}, channel)

    def test_dictionary_keeps_thai_words_whole(self):
        self.assertIn("ห่วงบาส", timeline.split_words("ลูกไม่เคยลงห่วงบาสมาตลอด"))

    def test_channel_signature_and_voice_reach_the_engine(self):
        tl = self.build(CHANNEL)
        self.assertEqual(tl["signature"]["sound"], "ting")
        self.assertEqual(tl["lines"][4]["voice"], "crook")
        self.assertEqual(self.build(None)["signature"]["sound"], "huss")

    def test_new_sounds_are_audible_and_repeatable(self):
        for make in (audio.ting, lambda: audio.ring(1.5), audio.coins, lambda: audio.siren(1.5)):
            a, b = make(), make()
            self.assertGreater(abs(a).max(), 0.05)
            self.assertTrue((a == b).all())


class AgentCheckTests(unittest.TestCase):
    def test_scores_decide_not_the_verdict_word(self):
        good = {"verdict": "pass", "scores": {k: 9 for k in agents.SCORES}}
        self.assertTrue(agents.review_passes(good))
        self.assertFalse(agents.review_passes({**good, "scores": {**good["scores"], "safety": 8}}))
        self.assertFalse(agents.review_passes({"verdict": "pass", "scores": {"hook": 9}}))
        self.assertFalse(agents.review_passes(None))

    def test_a_picture_that_was_not_opened_is_not_reviewed(self):
        pics = {"l01": Path("/x/l01.jpg"), "l02": Path("/x/l02.jpg")}
        review = {"shots": [{"line": "l01", "ok": True, "faults": []}, {"line": "l02", "ok": True, "faults": []}]}
        faults, unseen = agents.visual_faults(review, ["l01", "l02"], pics, {"/x/l01.jpg"})
        self.assertEqual((faults, unseen), ([], ["l02"]))

    def test_split_word_joins_the_dictionary_only_if_it_is_in_the_line(self):
        script = {"lines": [{"id": "l01", "text": "ลงห่วงบาสมาตลอด"}]}
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "words.txt"
            p.write_text("# words\n", encoding="utf-8")
            faults = [{"line": "l01", "kind": "word_split", "word": w} for w in ("ห่วงบาส", "ปลาทอง", "rm -rf", "ห่วงบาส")]
            self.assertEqual(agents.learn_words(faults, script, p), ["ห่วงบาส"])
            self.assertEqual(p.read_text(encoding="utf-8").split(), ["#", "words", "ห่วงบาส"])

    @unittest.skipUnless(shutil.which("python3.11"), "no Python 3.11 here")
    def test_the_code_loads_on_the_server_python(self):  # the server has 3.11; newer syntax would stop the loop there
        files = [str(p) for d in ("blocky", "shortclip", "dashboard") for p in (ROOT / d).rglob("*.py") if "node_modules" not in p.parts]
        r = subprocess.run(["python3.11", "-I", "-c", "import sys\nfor f in sys.argv[1:]: compile(open(f, encoding='utf-8').read(), f, 'exec')", *files],
                           capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr[-500:])

    def test_agents_get_what_they_need_in_one_message(self):
        ep = ROOT / "blocky/series/scam-town/ep2"
        critic = agents.material("critic", ep)
        for part in ("facts.json", "channel.json", "script.json", "The plan for this episode", "Another script of the series, ep1"):
            self.assertIn("## " + part, critic)
        self.assertNotIn("Another script", agents.material("writer", ep))  # stories stand alone: nothing to continue
        self.assertIn("vocab.json", agents.material("director", ep))
        look = agents.material("look", ep, ["l03"])
        self.assertIn('"l03"', look)
        self.assertNotIn('"id": "l04"', look)
        shots = json.loads((ep / "shots.json").read_text())["shots"]
        for s in shots:
            if "hat_circle" in s.get("fx", []):
                self.assertIn(f'"{s["line"]}": "the answer', look)

    def test_every_agent_has_a_skill_and_a_model(self):
        models = json.loads((ROOT / "config/models.json").read_text())
        for stage, skill in (("writer", "clip-writer"), ("critic", "clip-critic"), ("director", "clip-director"), ("look", "clip-visual-qa")):
            self.assertIn(stage, models)
            self.assertNotIn("---\nname", agents.skill_text(skill))

    def test_empty_purse_stops_before_spending(self):
        purse = agents.Purse(1.0)
        purse.spent = 0.99
        with self.assertRaises(agents.AgentError):
            agents.run(None, "writer", "clip-writer", "", OLD, purse)


if __name__ == "__main__":
    unittest.main()
