"""Blocky pipeline: gates, timeline and audio are deterministic and free (no network, no key)."""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "blocky"))

from pipeline import timeline, validate  # noqa: E402

EP1 = ROOT / "blocky/series/huss-town/ep1"


def load():
    return json.loads((EP1 / "script.json").read_text()), json.loads((EP1 / "shots.json").read_text())


class BlockyTests(unittest.TestCase):
    def test_ep1_passes_gates(self):
        script, shots = load()
        self.assertEqual(validate.check(script, shots, "huss-town", 1), [])

    def test_unknown_vocabulary_is_refused(self):
        script, shots = load()
        shots["shots"][3]["cast"][0]["act"] = "backflip"
        shots["shots"][4]["fx"] = ["explosion"]
        problems = " ".join(validate.check(script, shots, "huss-town", 1))
        self.assertIn("unknown act backflip", problems)
        self.assertIn("unknown fx explosion", problems)

    def test_shot_order_must_match_script(self):
        script, shots = load()
        shots["shots"].reverse()
        self.assertTrue(any("same order" in p for p in validate.check(script, shots, "huss-town", 1)))

    def test_timeline_places_huss_and_fits(self):
        script, shots = load()
        durs = {l["id"]: 2.6 for l in script["lines"]}
        durs["l01"] = 2.5
        tl = timeline.build(script, shots, durs)
        self.assertLessEqual(tl["lines"][0]["end"], 3.2)
        self.assertEqual(validate.check_timeline(tl), [])
        mains = [h for h in tl["huss"] if h["kind"] == "main"]
        self.assertEqual(len(mains), sum(l.get("huss", 0) for l in script["lines"]))
        # every breath comes after its line, before the next line starts
        for i, line in enumerate(tl["lines"][:-1]):
            for t in line["huss"]:
                self.assertGreater(t, line["end"])
                self.assertLess(t, tl["lines"][i + 1]["start"])
        # speaker breaths sit on one beat grid (so the remix lines up)
        grid = [round((h["t"] - tl["beat_anchor"]) / tl["beat"], 3) for h in tl["huss"] if h["kind"] == "speaker"]
        self.assertTrue(grid and all(abs(g - round(g)) < 1e-6 for g in grid))
        # karaoke words cover each line exactly
        for line in tl["lines"]:
            self.assertAlmostEqual(line["words"][0]["s"], line["start"], places=2)
            self.assertAlmostEqual(line["words"][-1]["e"], line["end"], places=2)
            self.assertEqual("".join(w["w"] for w in line["words"]), line["text"])

    def test_too_long_episode_fails_gate(self):
        script, shots = load()
        tl = timeline.build(script, shots, {l["id"]: 4.5 for l in script["lines"]})
        self.assertTrue(any("50–70" in p for p in validate.check_timeline(tl)))

    def test_audio_is_deterministic(self):
        try:
            from pipeline import audio
        except ImportError:
            self.skipTest("scipy not installed")
        a, b = audio.huss_sample(7), audio.huss_sample(7)
        self.assertTrue((a == b).all())
        self.assertLessEqual(abs(a).max(), 1.0)


if __name__ == "__main__":
    unittest.main()
