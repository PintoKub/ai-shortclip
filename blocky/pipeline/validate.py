"""Deterministic gates for blocky episodes (an LLM cannot approve its own work)."""
from __future__ import annotations

import json
import os
import re
import subprocess
from pathlib import Path

from shortclip.validate import ValidationError, validate_script

# The engine's vocabulary. Anything else in shots.json is refused here, before money is spent.
ACTS = {"idle", "hold", "dribble", "dribble_tired", "walk", "walk_laugh", "walk_point", "dance", "laugh", "point",
        "exhausted", "shock", "look_up", "announce", "phone", "phone_show", "hype", "gasp", "sit", "cry", "run"}
MOODS = {"neutral", "focus", "sad", "laugh", "happy", "shock", "tired", "smug", "shout", "angry"}
FX = {"invites", "speaker_pulse", "sweat", "mic_glint", "cable", "phone_chart", "no_voice", "confetti", "zoom_lines"}
TEXT_STYLES = {"title", "clock", "pop", "place", "huss", "quote", "alert", "meter", "name", "chart", "poster", "cliff"}
PLAZA = {"on", "off", "speakers", "huss"}
CROWD = {"party", "frozen", "freeze_then_dance", "dance", "none"}
MUSIC = {"intro", "chill", "cut", "silence", "remix", "sting", "tension", "cliff"}
CAST_IDS = re.compile(r"^(ch[1-8]|npc\d{1,2})$")
FFPROBE = os.environ.get("FFPROBE", "ffprobe")
FFMPEG = os.environ.get("FFMPEG", "ffmpeg")


def _vec(v, n=3):
    return isinstance(v, list) and len(v) == n and all(isinstance(x, (int, float)) for x in v)


def check(script: dict, shots: dict, series: str, number: int) -> list[str]:
    problems = []
    try:
        validate_script(script, series, number)
    except ValidationError as exc:
        problems.append(f"script: {exc}")
        return problems
    if any(line.get("huss", 0) not in range(0, 7) for line in script["lines"]):
        problems.append("script: huss must be 0–6 per line")
    rows = shots.get("shots", [])
    ids = [l["id"] for l in script["lines"]]
    if [s.get("line") for s in rows] != ids:
        problems.append("shots: need exactly one shot per script line, in the same order")
    for s in rows:
        tag = f"shot {s.get('line')}"
        cam = s.get("cam", {})
        if not (_vec(cam.get("from")) and _vec(cam.get("look"))):
            problems.append(f"{tag}: cam.from and cam.look must be [x,y,z]")
        for k in ("from2", "look2"):
            if k in cam and not _vec(cam[k]):
                problems.append(f"{tag}: cam.{k} must be [x,y,z]")
        if s.get("text_style", "pop") not in TEXT_STYLES:
            problems.append(f"{tag}: unknown text_style {s.get('text_style')}")
        w = s.get("world", {})
        if w.get("plaza", "on") not in PLAZA:
            problems.append(f"{tag}: world.plaza must be one of {sorted(PLAZA)}")
        if w.get("crowd", "party") not in CROWD:
            problems.append(f"{tag}: world.crowd must be one of {sorted(CROWD)}")
        if w.get("music", "silence") not in MUSIC:
            problems.append(f"{tag}: world.music must be one of {sorted(MUSIC)}")
        for fx in s.get("fx", []):
            if fx not in FX:
                problems.append(f"{tag}: unknown fx {fx}")
        for c in s.get("cast", []):
            if not CAST_IDS.match(str(c.get("id", ""))):
                problems.append(f"{tag}: cast id {c.get('id')} must be ch1..ch8 or npcN")
            if c.get("act", "idle") not in ACTS:
                problems.append(f"{tag}: unknown act {c.get('act')}")
            if c.get("mood", "neutral") not in MOODS:
                problems.append(f"{tag}: unknown mood {c.get('mood')}")
            if not _vec(c.get("pos")) or ("to" in c and not _vec(c["to"])):
                problems.append(f"{tag}: cast {c.get('id')} pos/to must be [x,y,z]")
    if rows and rows[0].get("text_style") != "title":
        problems.append("shots: first shot must use text_style 'title' (title card in the first 3 s)")
    return problems


def check_timeline(tl: dict) -> list[str]:
    p = []
    if tl["lines"][0]["end"] > 3.2:
        p.append(f"title narration ends at {tl['lines'][0]['end']}s (must be ≤ 3.2 s): shorten line 1 or raise speed")
    if not 50 <= tl["duration"] <= 70:
        p.append(f"episode is {tl['duration']}s (must be 50–70 s)")
    return p


def qa_video(mp4: Path) -> dict:
    if not mp4.exists():
        return {"passed": False, "error": f"{mp4} missing"}
    info = json.loads(subprocess.run([FFPROBE, "-v", "error", "-show_streams", "-show_format", "-of", "json", str(mp4)],
                                     capture_output=True, text=True, check=True).stdout)
    v = next(s for s in info["streams"] if s["codec_type"] == "video")
    a = next((s for s in info["streams"] if s["codec_type"] == "audio"), None)
    num, den = map(int, v["r_frame_rate"].split("/"))
    dur = float(info["format"]["duration"])
    lufs = tp = None
    if a:
        log = subprocess.run([FFMPEG, "-hide_banner", "-nostats", "-i", str(mp4), "-af", "ebur128=peak=true", "-f", "null", "-"],
                             capture_output=True, text=True).stderr
        m = re.findall(r"I:\s+(-?[\d.]+) LUFS", log)
        t = re.findall(r"Peak:\s+(-?[\d.]+) dBFS", log)
        lufs = float(m[-1]) if m else None
        tp = float(t[-1]) if t else None
    checks = {"size_1080x1920": (v["width"], v["height"]) == (1080, 1920), "fps_30": num / den == 30,
              "duration_50_70": 50 <= dur <= 70, "has_audio": a is not None,
              "loudness_-16_-12": lufs is not None and -16 <= lufs <= -12,
              "true_peak_le_-1": tp is not None and tp <= -1.0}
    return {"passed": all(checks.values()), "checks": checks, "duration": round(dur, 3), "lufs": lufs, "true_peak": tp}
