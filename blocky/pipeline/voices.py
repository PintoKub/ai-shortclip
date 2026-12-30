"""Local narrator voices: free, offline, allowed in videos that earn money.

  python3 blocky/pipeline/voices.py setup            # once: installs the engine and model (about 8 GB, 13 GB with an NVIDIA card)
  python3 blocky/pipeline/voices.py list
  python3 blocky/pipeline/voices.py say ton "สวัสดี" out.wav

The model is VoxCPM2 (code and weights Apache-2.0, free for commercial use). Every voice in blocky/voices was invented
by it from a written description, so nobody's real voice is copied: only add voices made that way, or your own voice.
It runs in its own Python environment because it needs Python 3.10-3.12 and big libraries the rest does not.
A graphics card is used when there is one; a normal CPU works too, at about 3-4 s per second of speech (more than a minute on one from before 2013).
"""
from __future__ import annotations

import atexit
import hashlib
import json
import os
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
VOICES = ROOT / "blocky/voices"
HOME = Path(os.environ.get("BLOCKY_VOICE_HOME") or ROOT / "db/voice-model")
REPO, REV = "openbmb/VoxCPM2", "7936080b41163874f38610f46f438e2c0757f9fd"
PACKAGES = ["voxcpm==2.0.3", "torch==2.9.1", "torchaudio==2.9.1", "torchcodec<0.10", "soundfile"]
CPU_TORCH = ["--index-url", "https://download.pytorch.org/whl/cpu", "torch==2.9.1", "torchaudio==2.9.1"]  # 5 GB smaller
SETUP = "python3 blocky/pipeline/voices.py setup"


class VoiceError(RuntimeError):
    pass


def catalog() -> dict:
    return json.loads((VOICES / "voices.json").read_text(encoding="utf-8"))["voices"]


def fingerprint(name: str) -> str:
    """Changes when the voice is re-made, so cached lines are spoken again."""
    v = catalog().get(name)
    if not v:
        raise VoiceError(f"no local voice {name!r}; choose from {', '.join(catalog())}")
    return hashlib.sha1((VOICES / f"{name}.wav").read_bytes() + v["text"].encode()).hexdigest()[:12]


def python() -> Path:
    return HOME / ("env/Scripts/python.exe" if os.name == "nt" else "env/bin/python")


def ready() -> bool:
    return python().exists() and (HOME / "model/.complete").exists()


def old_cpu(info: str | None = None) -> dict:
    """x86 processors from before 2013 have no AVX2, and torch's math library then dies with "Illegal instruction"."""
    if info is None:
        try:
            info = Path("/proc/cpuinfo").read_text()
        except OSError:
            return {}
    flags = next((line.split() for line in info.splitlines() if line.startswith("flags")), [])
    return {"MKL_ENABLE_INSTRUCTIONS": "AVX"} if "avx" in flags and "avx2" not in flags else {}


class Speaker:
    """One helper process that keeps the model in memory (about 6 GB) for a whole episode."""

    def __init__(self, cmd: list[str] | None = None, start_s: int = 600, line_s: int = 3600):
        if not cmd and not ready():
            raise VoiceError(f"local voices are not installed yet: {SETUP}")
        self.log = tempfile.TemporaryFile("w+")
        self.line_s = line_s  # only there to end a hang: an old CPU needs a minute or more per second of speech
        env = {**os.environ, "HF_HUB_OFFLINE": "1", "PYTHONUNBUFFERED": "1", **old_cpu()}
        self.p = subprocess.Popen(cmd or [str(python()), str(Path(__file__).resolve()), "_worker", str(HOME / "model")],
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.log, text=True, env=env)
        atexit.register(self.close)
        self.lines: queue.Queue = queue.Queue()
        threading.Thread(target=self._listen, daemon=True).start()
        self._read(start_s)

    def _listen(self):
        for line in self.p.stdout:
            if line.startswith("@"):
                self.lines.put(json.loads(line[1:]))
        self.lines.put(None)  # it ended

    def _read(self, wait: int) -> dict:
        try:
            got = self.lines.get(timeout=wait)
        except queue.Empty:
            self.close()
            raise VoiceError(f"voice engine gave no answer in {wait} s") from None
        if got is None:
            code = self.p.wait()
            self.log.seek(0)
            raise VoiceError("voice engine stopped: " + ("out of memory (it needs about 6 GB free)" if code in (-9, 137) else self.log.read()[-600:].strip()))
        if got.get("error"):
            raise VoiceError(got["error"])
        return got

    def say(self, name: str, text: str, out: Path, take: int = 0) -> dict:
        v = catalog()[name]
        try:
            self.p.stdin.write(json.dumps({"text": text, "ref": str(VOICES / f"{name}.wav"), "ref_text": v["text"], "out": str(out), "take": take}) + "\n")
            self.p.stdin.flush()
        except BrokenPipeError:
            pass  # it died between lines: _read says why
        return self._read(self.line_s)

    def close(self):
        if self.p.poll() is None:
            self.p.terminate()
            try:
                self.p.wait(10)
            except subprocess.TimeoutExpired:
                self.p.kill()


_speaker: Speaker | None = None


def say(name: str, text: str, take: int = 0) -> bytes:
    global _speaker
    fingerprint(name)
    if _speaker is None or _speaker.p.poll() is not None:
        _speaker = Speaker()
    with tempfile.TemporaryDirectory() as d:
        _speaker.say(name, text, Path(d) / "a.wav", take)
        return (Path(d) / "a.wav").read_bytes()


def release() -> None:
    """Give the memory back once an episode is spoken: rendering needs it."""
    global _speaker
    if _speaker:
        _speaker.close()
        _speaker = None


def believable(text: str, seconds: float) -> bool:
    """Thai runs at roughly 8-22 characters a second. Outside that the model skipped words or rambled."""
    n = sum(c.isalnum() or "\u0e30" <= c <= "\u0e4e" for c in text)
    return n / 26 <= seconds <= n / 5 + 1.2


def _worker(model_dir: str) -> None:
    out, sys.stdout = sys.stdout, sys.stderr  # libraries print; only our own answers go to stdout

    def answer(**kw):
        out.write("@" + json.dumps(kw) + "\n")
        out.flush()
    try:
        import numpy as np
        import soundfile as sf
        import torch
        from voxcpm import VoxCPM
        gpu = torch.cuda.is_available()
        m = VoxCPM.from_pretrained(model_dir, load_denoiser=False, optimize=gpu, device="auto")
        rate = m.tts_model.sample_rate
    except Exception as exc:
        return answer(error=f"{type(exc).__name__}: {exc}"[:400])
    answer(ready=True, gpu=gpu)
    for line in sys.stdin:
        job = json.loads(line)
        try:
            best = None
            for t in range(3):  # same line, same seed: a rebuild sounds the same
                torch.manual_seed(int(hashlib.sha1(job["text"].encode()).hexdigest()[:8], 16) + 10 * job.get("take", 0) + t)
                wav = m.generate(text=job["text"], prompt_wav_path=job["ref"], prompt_text=job["ref_text"], reference_wav_path=job["ref"],
                                 cfg_value=2.0, inference_timesteps=10, max_len=60 + 4 * len(job["text"]))
                spoken = wav[np.abs(wav) > 0.01]
                best = wav
                if len(spoken) and believable(job["text"], len(wav) / rate):
                    break
            else:
                raise RuntimeError(f"no usable take after 3 tries for: {job['text']}")
            sf.write(job["out"], best, rate)
            answer(seconds=round(len(best) / rate, 2), tries=t + 1)
        except Exception as exc:
            answer(error=f"{type(exc).__name__}: {exc}"[:400])


def setup() -> None:
    HOME.mkdir(parents=True, exist_ok=True)
    smi = shutil.which("nvidia-smi")
    gpu = bool(smi) and subprocess.run([smi], capture_output=True).returncode == 0  # installed is not enough: the driver must answer
    room = 14 if gpu else 10
    if shutil.disk_usage(HOME).free < room * 1e9 and not ready():
        raise VoiceError(f"needs about {room} GB free in {HOME} (set BLOCKY_VOICE_HOME to use another disk)")
    env, uv = HOME / "env", shutil.which("uv")
    works = python().exists() and subprocess.run([str(python()), "-c", "import voxcpm"], capture_output=True).returncode == 0
    if not works:
        if uv:
            subprocess.run([uv, "venv", "-q", "--clear", "--python", "3.12", str(env)], check=True)
            install = [uv, "pip", "install", "--python", str(python())]
        else:
            py = next((p for p in ("python3.12", "python3.11", "python3.10") if shutil.which(p)), None)
            if not py and (3, 10) <= sys.version_info[:2] <= (3, 12):
                py = sys.executable
            if not py:
                raise VoiceError("needs Python 3.10-3.12, or uv (https://docs.astral.sh/uv/), which fetches one")
            subprocess.run([py, "-m", "venv", "--clear", str(env)], check=True)
            install = [str(python()), "-m", "pip", "install"]
        if not gpu:  # first, so that the next line finds torch in place and leaves the graphics card libraries out
            subprocess.run([*install, *CPU_TORCH], check=True)
        subprocess.run([*install, *PACKAGES], check=True)
    subprocess.run([str(python()), "-c", "import sys; from huggingface_hub import snapshot_download as d; d(sys.argv[1], revision=sys.argv[2], local_dir=sys.argv[3])",
                    REPO, REV, str(HOME / "model")], check=True)
    (HOME / "model/.complete").write_text(REV)
    print("✓ local voices are ready")


def main(argv: list[str]) -> int:
    try:
        if argv[:1] == ["_worker"]:
            _worker(argv[1])
        elif argv[:1] == ["setup"]:
            setup()
        elif argv[:1] == ["list"]:
            print("installed" if ready() else f"not installed yet: {SETUP}")
            for k, v in catalog().items():
                print(f"  {k:6} {v['name']} · {v['th']}")
        elif argv[:1] == ["say"] and len(argv) == 4:
            Path(argv[3]).write_bytes(say(argv[1], argv[2]))
            print("✓", argv[3])
        else:
            print(__doc__)
            return 2
    except (VoiceError, subprocess.CalledProcessError) as exc:
        print("✗", exc)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
