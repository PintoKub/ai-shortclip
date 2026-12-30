"""Local voices: every character its own voice, licence gate, and clear errors when the engine is missing or dies."""
import json
import math
import struct
import subprocess
import sys
import tempfile
import unittest
import wave
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "blocky"))

from pipeline import tts, voices  # noqa: E402

FAKE = '''
import json, shutil, sys
print("library noise"); print("@" + json.dumps({"ready": True}), flush=True)
for line in sys.stdin:
    j = json.loads(line)
    if "die" in j["text"]: sys.exit(3)
    if "bad" in j["text"]: print("@" + json.dumps({"error": "no usable take"}), flush=True); continue
    shutil.copy(j["ref"], j["out"]); print("@" + json.dumps({"seconds": 1}), flush=True)
'''


def tone(path: Path, hz: int):
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(48000)
        w.writeframes(b"".join(struct.pack("<h", int(9000 * math.sin(i * hz / 48000 * 6.283))) for i in range(24000)))


class VoiceTests(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.dir = Path(t.name)
        for n, hz in (("a", 200), ("b", 400)):
            tone(self.dir / f"{n}.wav", hz)
        (self.dir / "voices.json").write_text(json.dumps({"voices": {n: {"name": n, "th": n, "text": "x"} for n in "ab"}}))
        for p in (mock.patch.object(voices, "VOICES", self.dir), mock.patch.object(voices, "_speaker", None)):
            p.start()
            self.addCleanup(p.stop)
        (self.dir / "fake.py").write_text(FAKE)
        self.made = []
        real = voices.Speaker

        def fake():
            self.made.append(real([sys.executable, str(self.dir / "fake.py")]))
            self.addCleanup(self.made[-1].p.stdout.close)
            self.addCleanup(self.made[-1].p.stdin.close)
            self.addCleanup(self.made[-1].close)
            return self.made[-1]
        p = mock.patch.object(voices, "Speaker", fake)
        p.start()
        self.addCleanup(p.stop)

    def line(self, text, voice):
        return tts.synth_line(text, self.dir / "out", {"engine": "local", "voice": voice})

    def test_characters_get_their_own_voice_from_one_engine(self):
        a, b = self.line("สวัสดี", "a"), self.line("สวัสดี", "b")
        self.assertNotEqual(a.read_bytes(), b.read_bytes())
        self.assertEqual(len(self.made), 1, "the model is loaded once per episode")

    def test_a_remade_voice_is_spoken_again(self):
        a = self.line("สวัสดี", "a")
        self.assertEqual(a, self.line("สวัสดี", "a"))
        tone(self.dir / "a.wav", 300)
        self.assertNotEqual(a, self.line("สวัสดี", "a"))

    def test_changing_the_speed_does_not_run_the_model_again(self):
        slow = self.line("สวัสดี", "a")
        self.made[-1].close()
        fast = tts.synth_line("สวัสดี", self.dir / "out", {"engine": "local", "voice": "a", "speed": 1.5})
        self.assertLess(tts.duration(fast), tts.duration(slow))
        self.assertEqual(len(self.made), 1)

    def test_an_approved_recording_is_used_instead_of_the_model(self):
        first = self.dir / "ep1/out/voice"
        voice = {"engine": "local", "voice": "a"}
        wav = tts.synth_line("สวัสดี", first, voice)
        raw = next(first.glob("raw_*.wav"))
        takes = self.dir / "ep2/takes"
        takes.mkdir(parents=True)
        tts.subprocess.run([tts.FFMPEG, "-y", "-v", "error", "-i", str(raw), str(takes / f"{raw.stem}.flac")], check=True)
        with mock.patch.dict(tts.ENGINES, local=mock.Mock(side_effect=AssertionError("ran the model"))):
            again = tts.synth_line("สวัสดี", self.dir / "ep2/out/voice", voice)
        self.assertEqual(again.read_bytes(), wav.read_bytes())

    def test_old_processors_get_the_math_library_setting(self):
        self.assertEqual(voices.old_cpu("flags\t\t: sse avx f16c\n"), {"MKL_ENABLE_INSTRUCTIONS": "AVX"})
        self.assertEqual(voices.old_cpu("flags\t\t: sse avx avx2\n"), {})
        self.assertEqual(voices.old_cpu("processor: 0\n"), {})

    def test_a_line_can_be_said_again_and_memory_is_given_back(self):
        a = self.line("สวัสดี", "a")
        b = tts.synth_line("สวัสดี", self.dir / "out", {"engine": "local", "voice": "a", "take": 2})
        self.assertNotEqual(a, b)
        tts.finish()
        self.assertIsNotNone(self.made[0].p.poll())

    def test_errors_are_clear(self):
        for text, voice, why in (("x", "nobody", "choose from a, b"), ("bad", "a", "no usable take"), ("die", "a", "engine stopped")):
            with self.assertRaisesRegex(tts.TTSError, why):
                self.line(text, voice)
        self.assertTrue(self.line("หลังจากพังแล้วก็กลับมาได้", "a").exists())

    def test_missing_engine_says_how_to_install(self):
        mock.patch.stopall()
        with mock.patch.object(voices, "HOME", self.dir / "none"), self.assertRaisesRegex(voices.VoiceError, "setup"):
            voices.Speaker()

    def test_skipped_or_rambling_speech_is_refused(self):
        text = "เมื่อเช้ามีคนแปลกหน้ามาเคาะประตูบ้าน"
        self.assertTrue(voices.believable(text, 2.5))
        self.assertFalse(voices.believable(text, 0.5))
        self.assertFalse(voices.believable(text, 15))

    def test_licence_list(self):
        self.assertEqual(tts.LICENSED, {"local", "gcloud"})


class CatalogTests(unittest.TestCase):
    def test_every_shipped_voice_is_complete_and_invented(self):
        shipped = voices.catalog()
        self.assertGreaterEqual(len(shipped), 5)
        for n, v in shipped.items():
            self.assertTrue(v["design"] and v["text"] and v["name"], n)
            secs = tts.duration(voices.VOICES / f"{n}.wav")
            self.assertTrue(3 < secs < 15, n)
            tracked = subprocess.run(["git", "check-ignore", "-q", str(voices.VOICES / f"{n}.wav")], cwd=ROOT).returncode
            self.assertNotEqual(tracked, 0, f"{n}.wav must be in git")

    def test_channels_use_voices_that_exist(self):
        for p in (ROOT / "blocky/series").glob("*/channel.json"):
            c = json.loads(p.read_text())
            if c["voice"].get("engine") == "local":
                for who in (c["voice"], *c.get("voices", {}).values()):
                    self.assertIn(who.get("voice", c["voice"]["voice"]), voices.catalog(), p)


class SetupTests(unittest.TestCase):
    def installs(self, card, driver=0):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        ran = []
        with mock.patch.object(voices, "HOME", Path(t.name)), mock.patch.object(voices.subprocess, "run", lambda a, **k: ran.append([str(x) for x in a]) or mock.Mock(returncode=driver)), \
                mock.patch.object(voices.shutil, "which", lambda n: f"/bin/{n}" if n == "uv" or (card and n == "nvidia-smi") else None), \
                mock.patch.object(voices.shutil, "disk_usage", lambda p: mock.Mock(free=20e9)):
            (Path(t.name) / "model").mkdir()
            voices.setup()
        return [a for a in ran if "install" in a]

    def test_without_a_graphics_card_the_small_torch_goes_in_first(self):
        small, rest = self.installs(card=False)
        self.assertIn("https://download.pytorch.org/whl/cpu", small)
        self.assertNotIn("https://download.pytorch.org/whl/cpu", rest)
        self.assertEqual(len(self.installs(card=True)), 1)
        self.assertEqual(len(self.installs(card=True, driver=9)), 2)  # a card whose driver is broken is no card


if __name__ == "__main__":
    unittest.main()
