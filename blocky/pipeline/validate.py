"""Deterministic gates for blocky episodes (an LLM cannot approve its own work)."""
from __future__ import annotations

import json
import os
import re
import subprocess
from pathlib import Path
from urllib.parse import urlparse

from shortclip.validate import ValidationError, validate_script

from . import playbook  # noqa: E402

# The engine's vocabulary lives in blocky/vocab.json (one list for gate, skills and engine tests).
# Anything else in shots.json is refused here, before money is spent.
VOCAB = json.loads((Path(__file__).resolve().parent.parent / "vocab.json").read_text(encoding="utf-8"))
ACTS, MOODS, FX = set(VOCAB["act"]), set(VOCAB["mood"]), set(VOCAB["fx"])
TEXT_STYLES, PLAZA, CROWD, MUSIC = set(VOCAB["text_style"]), set(VOCAB["plaza"]), set(VOCAB["crowd"]), set(VOCAB["music"])
SETS, LIGHTS, PROPS, HOLDS, APPS = (set(VOCAB[k]) for k in ("set", "light", "prop", "hold", "phone_app"))
NEEDS_TO = {"walk", "walk_laugh", "walk_point", "run"}
CAST_IDS = re.compile(r"^(ch[1-8]|npc\d{1,2})$")
FFPROBE = os.environ.get("FFPROBE", "ffprobe")
FFMPEG = os.environ.get("FFMPEG", "ffmpeg")


def _vec(v, n=3):
    return isinstance(v, list) and len(v) == n and all(isinstance(x, (int, float)) for x in v)


def _phone(p: dict) -> list[str]:
    out, app = [], p.get("app")
    if app not in APPS:
        return [f"phone.app must be one of {sorted(APPS)}"]
    if not str(p.get("title", "")).strip():
        out.append("phone.title missing")
    if len(str(p.get("title", ""))) > 22:
        out.append("phone.title is longer than 22 characters")
    if app in ("sms", "chat"):
        msgs = p.get("msgs") or []
        if not 1 <= len(msgs) <= 4:
            out.append("phone.msgs needs 1–4 messages")
        out += [f"phone message longer than 60 characters: {m.get('text')}" for m in msgs if len(str(m.get("text", ""))) > 60]
        out += ["phone message needs from 'them' or 'me' and text" for m in msgs if m.get("from") not in ("them", "me") or not m.get("text")]
    if app == "bank" and not all(isinstance(p.get(k), (int, float)) for k in ("from", "to")):
        out.append("phone.bank needs numbers from and to")
    if app == "web" and (not p.get("url") or not 1 <= len(p.get("fields") or []) <= 3):
        out.append("phone.web needs url and 1–3 fields")
    # a made-up scam address must never be a real site: only the reserved .example domain
    for url in re.findall(r"[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}", json.dumps(p, ensure_ascii=False)):
        if not url.lower().endswith(".example"):
            out.append(f"address {url} could be real: use a name ending in .example")
    return out


def site(url: str) -> str:
    """news.example.co.uk and www.example.co.uk are one source, not two."""
    parts = (urlparse(url).hostname or "").lower().split(".")
    return ".".join(parts[-3:] if len(parts) > 2 and len(parts[-1]) == 2 and len(parts[-2]) <= 3 else parts[-2:])


def case_facts_problem(facts: list[dict]) -> str:
    """A real case needs two sources that do not depend on each other, and advice that is true today."""
    case = [f for f in facts if f.get("kind") == "case"]
    if len(case) < 2 or len({site(f["url"]) for f in case}) < 2:
        return "a real case needs at least 2 facts of kind \"case\" from 2 different websites"
    return "" if any(f.get("kind") == "advice" for f in facts) else "no fact of kind \"advice\" supports the warning"


def case_problems(script: dict, facts: dict) -> list[str]:
    rows, case = [f for f in facts.get("facts", []) if f.get("url")], facts.get("case") or {}
    p = [] if case.get("where") and case.get("year") else ["facts.json: this channel tells real cases: \"case\" needs where and year"]
    why = case_facts_problem(rows)
    if why:
        return [*p, f"facts.json: {why}"]
    kind = {f.get("id"): f.get("kind") for f in rows}
    told = [(l["beat"], i) for l in script["lines"] for i in l.get("facts", []) if kind.get(i) == "case"]
    if len({i for _, i in told}) < 2:
        p.append("script: tell at least 2 different facts of the real case")
    if not any(b in ("hook", "setup") for b, _ in told):
        p.append("script: a hook or setup line must state a fact of the real case, so viewers know early that it happened")
    if not any(kind.get(i) == "advice" for l in script["lines"] for i in l.get("facts", [])):
        p.append("script: the warning line must point to a fact of kind advice")
    return p


SERIAL = re.compile(r"EP\s*\.?\s*[0-9๐-๙]|(ตอน|คดี|เรื่อง)(ต่อไป|หน้า(?!ตา|ร้อน|ฝน|หนาว|ที่)|ที่แล้ว|ก่อนหน้า)|ตอนที่\s*([0-9๐-๙]|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ)", re.I)


def bank_problems(shots: dict) -> list[str]:
    """Without `row` the engine makes up three transfers: fine for a joke, not for a real case."""
    return [f"shots: {s['line']} bank screen in a real case needs unit, label and row, with amounts from facts.json only"
            for s in shots.get("shots", []) if (s.get("phone") or {}).get("app") == "bank" and not all(s["phone"].get(k) for k in ("unit", "label", "row"))]


def standalone_problems(script: dict, show: str) -> list[str]:
    """Every story of this channel stands alone: no numbers, nothing about another video."""
    p = [] if re.fullmatch(re.escape(show) + r" : \S.*", script["title"]) else [f'script: title must be "{show} : <name>", without a number']
    said = [("title", script["title"]), ("end_tease", script.get("end_tease", "")), *(("title_options", t) for t in script["title_options"])]
    said += [(l["id"], f"{l['text']} | {l.get('on_screen', '')}") for l in script["lines"]]
    return p + [f"script: {where} points to another episode ({m[0]}): every story here stands alone" for where, text in said if (m := SERIAL.search(text))]


def channel_rules(script: dict, shots: dict, channel: dict, facts: dict | None) -> list[str]:
    """Rules a channel switches on in channel.json → "gates"."""
    g, p = channel.get("gates") or {}, []
    beat = {l["id"]: l["beat"] for l in script["lines"]}
    if g.get("facts"):
        known = {f.get("id") for f in (facts or {}).get("facts", []) if str(f.get("url", "")).startswith("https://") and f.get("claim")}
        used = {f for l in script["lines"] for f in l.get("facts", [])}
        if len(known) < 2:
            p.append("facts.json: need at least 2 facts, each with a claim and an https source url")
        p += [f"script: line uses fact {f}, which has no source in facts.json" for f in sorted(used - known)]
        if not used:
            p.append('script: no line points to a fact (add "facts": ["f1"] to the lines that state one)')
    if g.get("real_cases_from") and script["episode"] >= g["real_cases_from"]:
        p += case_problems(script, facts or {}) + bank_problems(shots or {})
    if g.get("hidden_prop") and shots:
        planted = [s["line"] for s in shots["shots"] for x in s.get("props", []) if x.get("id") == g["hidden_prop"] and x.get("hidden")]
        if len(planted) != 1:
            p.append(f"shots: plant exactly one {g['hidden_prop']} with \"hidden\": true (found {len(planted)})")
        elif beat.get(planted[0]) in ("twist", "cliff"):
            p.append(f"shots: the hidden {g['hidden_prop']} must be planted before the twist")
    if g.get("flag_card") and shots and sum(s.get("text_style") == "flag" for s in shots["shots"]) != 1:
        p.append("shots: exactly one shot must use text_style 'flag' (the warning sign to remember)")
    voices = set(channel.get("voices") or {})
    p += [f"script: {l['id']} uses unknown voice {l['voice']}" for l in script["lines"] if l.get("voice") and l["voice"] not in voices]
    return p


def check(script: dict, shots: dict, series: str, number: int, channel: dict | None = None,
          facts: dict | None = None, knobs: dict | None = None) -> list[str]:
    channel, knobs = channel or {}, knobs or {}
    problems = []
    try:
        validate_script(script, series, number, playbook.LIMITS[knobs.get("length", "60")]["lines"], not channel.get("standalone"))
    except ValidationError as exc:
        problems.append(f"script: {exc}")
        return problems
    if any(line.get("sig", line.get("huss", 0)) not in range(0, 7) for line in script["lines"]):
        problems.append("script: sig (signature sound) must be 0–6 per line")
    problems += channel_rules(script, shots, channel, facts)
    if channel.get("standalone"):
        problems += standalone_problems(script, channel.get("channel", ""))
    problems += playbook.knob_problems(script, knobs, channel.get("channel", ""))
    if shots is None:  # the writer's turn: there are no shots yet
        return problems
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
        if w.get("set", "town") not in SETS:
            problems.append(f"{tag}: world.set must be one of {sorted(SETS)}")
        if "light" in w and w["light"] not in LIGHTS:
            problems.append(f"{tag}: world.light must be one of {sorted(LIGHTS)}")
        if "phone" in s:
            problems += [f"{tag}: {x}" for x in _phone(s["phone"])]
        for pr in s.get("props", []):
            if pr.get("id") not in PROPS or not _vec(pr.get("pos")):
                problems.append(f"{tag}: prop {pr.get('id')} must be one of {sorted(PROPS)} with pos [x,y,z]")
        if "text_at" in s and s["text_at"] not in [c.get("id") for c in s.get("cast", [])]:
            problems.append(f"{tag}: text_at must name someone in this shot's cast")
        for fx in s.get("fx", []):
            if fx not in FX:
                problems.append(f"{tag}: unknown fx {fx}")
        for c in s.get("cast", []):
            if not CAST_IDS.match(str(c.get("id", ""))):
                problems.append(f"{tag}: cast id {c.get('id')} must be ch1..ch8 or npcN")
            if c.get("act", "idle") not in ACTS:
                problems.append(f"{tag}: unknown act {c.get('act')}")
            if c.get("act") in NEEDS_TO and "to" not in c:
                problems.append(f"{tag}: act {c['act']} needs `to`")
            if "hold" in c and c["hold"] not in HOLDS:
                problems.append(f"{tag}: hold must be one of {sorted(HOLDS)}")
            if "as" in c and c["as"] not in (channel.get("disguises") or {}):
                problems.append(f"{tag}: unknown disguise {c['as']}")
            if c.get("mood", "neutral") not in MOODS:
                problems.append(f"{tag}: unknown mood {c.get('mood')}")
            if not _vec(c.get("pos")) or ("to" in c and not _vec(c["to"])):
                problems.append(f"{tag}: cast {c.get('id')} pos/to must be [x,y,z]")
    if rows and rows[0].get("text_style") != "title":
        problems.append("shots: first shot must use text_style 'title' (title card in the first 3 s)")
    return problems


def check_timeline(tl: dict, seconds: tuple[int, int] = (50, 70)) -> list[str]:
    p = []
    if tl["lines"][0]["end"] > 3.2:
        p.append(f"title narration ends at {tl['lines'][0]['end']}s (must be ≤ 3.2 s): shorten line 1 or raise speed")
    if not seconds[0] <= tl["duration"] <= seconds[1]:
        p.append(f"episode is {tl['duration']}s (must be {seconds[0]}–{seconds[1]} s)")
    return p


def qa_video(mp4: Path, seconds: tuple[int, int] = (50, 70)) -> dict:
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
              f"duration_{seconds[0]}_{seconds[1]}": seconds[0] <= dur <= seconds[1], "has_audio": a is not None,
              "loudness_-16_-12": lufs is not None and -16 <= lufs <= -12,
              "true_peak_le_-1": tp is not None and tp <= -1.0}
    return {"passed": all(checks.values()), "checks": checks, "duration": round(dur, 3), "lufs": lufs, "true_peak": tp}
