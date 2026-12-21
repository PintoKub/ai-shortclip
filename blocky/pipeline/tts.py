"""Narration voices. Pluggable: every engine turns one line of Thai text into a mono 48 kHz WAV.

Engines
- gtranslate : Google Translate's read-aloud voice (no key). Works from most networks, one Thai voice.
               Like edge-tts it is an undocumented endpoint with NO commercial licence: fine for drafts,
               switch to a licensed engine before monetising.
- edge       : Microsoft Edge read-aloud (edge-tts package). th-TH-NiwatNeural / th-TH-PremwadeeNeural.
               Same licence caveat.
- gcloud     : Google Cloud Text-to-Speech (licensed, paid). Needs GOOGLE_TTS_API_KEY in .env.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import subprocess
import time
import urllib.parse
import urllib.request
from pathlib import Path

FFMPEG = os.environ.get("FFMPEG", "ffmpeg")
FFPROBE = os.environ.get("FFPROBE", "ffprobe")
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"


class TTSError(RuntimeError):
    pass


def _get(url: str, data: bytes | None = None, headers: dict | None = None, tries: int = 4) -> bytes:
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, data=data, headers={"User-Agent": UA, **(headers or {})})
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.read()
        except Exception as exc:  # network hiccup: back off and retry
            last = exc
            time.sleep(1.5 * (i + 1))
    raise TTSError(f"TTS request failed: {last}")


def _gtranslate(text: str, voice: dict) -> bytes:
    q = urllib.parse.urlencode({"ie": "UTF-8", "client": "gtx", "tl": voice.get("lang", "th"), "q": text})
    return _get(f"https://translate.googleapis.com/translate_tts?{q}")


def _edge(text: str, voice: dict) -> bytes:
    import asyncio
    import edge_tts  # optional dependency

    async def run():
        out = b""
        async for chunk in edge_tts.Communicate(text, voice.get("voice", "th-TH-NiwatNeural")).stream():
            if chunk["type"] == "audio":
                out += chunk["data"]
        return out
    return asyncio.run(run())


def _gcloud(text: str, voice: dict) -> bytes:
    key = os.environ.get("GOOGLE_TTS_API_KEY")
    if not key:
        raise TTSError("gcloud engine needs GOOGLE_TTS_API_KEY in .env")
    body = json.dumps({"input": {"text": text},
                       "voice": {"languageCode": "th-TH", "name": voice.get("voice", "th-TH-Standard-A")},
                       "audioConfig": {"audioEncoding": "MP3"}}).encode()
    raw = _get(f"https://texttospeech.googleapis.com/v1/text:synthesize?key={key}", data=body,
               headers={"Content-Type": "application/json"})
    return base64.b64decode(json.loads(raw)["audioContent"])


ENGINES = {"gtranslate": _gtranslate, "edge": _edge, "gcloud": _gcloud}


def duration(path: Path) -> float:
    out = subprocess.run([FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                         capture_output=True, text=True, check=True).stdout
    return float(out.strip())


def synth_line(text: str, out_dir: Path, voice: dict) -> Path:
    """Cached: same text + voice settings -> same file. Returns trimmed 48 kHz mono WAV."""
    engine = voice.get("engine", "gtranslate")
    if engine not in ENGINES:
        raise TTSError(f"unknown TTS engine {engine}")
    key = hashlib.sha1(json.dumps([text, voice], sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:16]
    out_dir.mkdir(parents=True, exist_ok=True)
    wav = out_dir / f"{key}.wav"
    if wav.exists() and wav.stat().st_size > 1000:
        return wav
    raw = out_dir / f"{key}.mp3"
    audio = ENGINES[engine](text, voice)
    if len(audio) < 500:
        raise TTSError(f"TTS returned no audio for: {text}")
    raw.write_bytes(audio)
    speed = float(voice.get("speed", 1.0))
    pitch = float(voice.get("pitch", 1.0))  # >1 higher, <1 deeper (changes timbre for character voices)
    filters = []
    if pitch != 1.0:
        filters += [f"asetrate=24000*{pitch}", "aresample=24000", f"atempo={1 / pitch:.4f}"]
    if speed != 1.0:
        filters.append(f"atempo={speed}")
    # trim leading/trailing silence so the timeline controls every gap
    # cap pauses inside a line at ~0.12 s (the TTS leaves long gaps at spaces), then trim the ends
    filters += ["silenceremove=stop_periods=-1:stop_duration=0.12:stop_threshold=-42dB:stop_silence=0.12",
                "silenceremove=start_periods=1:start_threshold=-45dB",
                "areverse", "silenceremove=start_periods=1:start_threshold=-45dB", "areverse"]
    subprocess.run([FFMPEG, "-y", "-v", "error", "-i", str(raw), "-af", ",".join(filters),
                    "-ar", "48000", "-ac", "1", str(wav)], check=True)
    raw.unlink(missing_ok=True)
    return wav
