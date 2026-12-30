"""Covers (thumbnails): three ideas per episode in cover.json, rendered from the episode's own 3D scene.

An agent designs them, sees them at viewing size once, and picks one. The owner can pick another one at any time.
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

from pipeline import agents
from pipeline.validate import ACTS, MOODS

TONES = {"yellow", "red", "blue", "green", "pink"}
KEYS = {"idea", "line", "at", "text", "sticker", "side", "tone", "low", "cam", "cast", "keep_phone", "focus", "size", "angle", "up"}


def width(s: str) -> int:
    """Letters that take room: Thai vowels and tone marks above or below do not."""
    return len(re.sub("[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]", "", s))


def problems(plan, shots: dict) -> list[str]:
    if not isinstance(plan, dict) or not isinstance(plan.get("options"), list) or len(plan["options"]) != 3:
        return ["cover.json needs exactly three options"]
    out, by = [], {s["line"]: s for s in shots["shots"]}
    if plan.get("pick") not in (1, 2, 3):
        out.append("pick must be 1, 2 or 3")
    for i, o in enumerate(plan["options"], 1):
        def bad(msg):
            out.append(f"option {i}: {msg}")
        if not isinstance(o, dict):
            bad("must be an object")
            continue
        if set(o) - KEYS:
            bad(f"unknown keys {sorted(set(o) - KEYS)}")
        text = o.get("text")
        if not isinstance(text, list) or not 1 <= len(text) <= 2 or not all(isinstance(t, str) and t.strip() for t in text):
            bad("text needs one or two lines")
        elif any(width(t) > 13 for t in text):
            bad("a text line is too long to read small")
        if width(str(o.get("sticker") or "")) > 10:
            bad("the sticker is too long")
        if o.get("tone", "yellow") not in TONES:
            bad(f"tone must be one of {sorted(TONES)}")
        if o.get("low") and o.get("sticker"):
            bad("low text and a sticker collide")
        if not isinstance(o.get("at", 0.5), (int, float)) or not 0 <= o.get("at", 0.5) <= 10:
            bad("at must be seconds inside the shot")
        shot = by.get(o.get("line"))
        if not shot:
            bad(f"no shot for line {o.get('line')}")
            continue
        cam = o.get("cam")
        if cam is not None:
            ok = isinstance(cam, dict) and all(isinstance(cam.get(k), list) and len(cam[k]) == 3 and all(isinstance(x, (int, float)) and abs(x) < 60 for x in cam[k]) for k in ("from", "look"))
            if not ok or not 15 <= cam.get("fov", 50) <= 90 or cam["from"] == cam["look"]:
                bad("cam needs from [x,y,z], look [x,y,z] and fov 15-90")
        ids = {c["id"] for c in shot.get("cast", [])}
        for k, lo, hi in (("size", 150, 700), ("angle", -75, 75), ("up", -0.8, 0.8)):
            if k in o and (not isinstance(o[k], (int, float)) or not lo <= o[k] <= hi):
                bad(f"{k} must be {lo} to {hi}")
        if "focus" in o and (o["focus"] not in ids or cam):
            bad("focus must be someone in that shot, and not together with cam")
        cast = o.get("cast") or {}
        for who, c in cast.items() if isinstance(cast, dict) else [("?", {})]:
            if who not in ids:
                bad(f"{who} is not in shot {o['line']}")
            elif not isinstance(c, dict) or set(c) - {"mood", "act"} or c.get("mood", "neutral") not in MOODS or c.get("act", "idle") not in ACTS:
                bad(f"cast.{who}: only a mood and an act from vocab.json")
    return out


def load(epdir: Path) -> dict | None:
    """The plan, if it still fits the current shots."""
    plan, shots = agents.read_json(epdir / "cover.json"), agents.read_json(epdir / "shots.json")
    return plan if plan and shots and not problems(plan, shots) else None


def sheet(epdir: Path) -> Path:
    out = epdir / "out/cover_sheet.jpg"
    files = [x for i in (1, 2, 3) for x in ("-i", str(epdir / f"out/cover_{i}.png"))]
    subprocess.run(["ffmpeg", "-y", "-v", "error", *files, "-filter_complex",
                    "[0]scale=270:-1[a];[1]scale=270:-1[b];[2]scale=270:-1[c];[a][b][c]hstack=3", "-q:v", "3", str(out)], check=True)
    return out


def pick(epdir: Path, n: int) -> None:
    plan = load(epdir)
    if not plan or n not in (1, 2, 3) or not (epdir / f"out/cover_{n}.png").exists():
        raise ValueError("no such cover")
    plan["pick"] = n
    (epdir / "cover.json").write_text(json.dumps(plan, ensure_ascii=False, indent=1), encoding="utf-8")
    shutil.copyfile(epdir / f"out/cover_{n}.png", epdir / "out/cover.png")


def design(epdir: Path, ev, render, model: str | None = None, note: str = "", cap: float = 0.6) -> float:
    """Agent draws up three covers, sees them, repairs them once. → what it cost. `render(epdir)` makes the pictures."""
    purse, shots, file = agents.Purse(cap), agents.read_json(epdir / "shots.json"), epdir / "cover.json"
    old = file.read_bytes() if file.exists() else None
    task = ("Read script.json, shots.json and blocky/vocab.json, then write cover.json with three options." +
            (f"\nThe owner says about the last covers: {note}" if note else ""))
    try:
        for turn in range(2):
            for _ in range(2):
                agents.run(ev, "thumbnail", "clip-cover", task, epdir, purse, tools="Read,Write,Edit,Glob", model=model, turns=25)
                bad = problems(agents.read_json(file), shots)
                if not bad:
                    break
                task = "cover.json is refused. Fix exactly this:\n- " + "\n- ".join(bad)
            else:
                raise agents.AgentError("cover: " + "; ".join(bad[:3]))
            render(epdir)
            seen = agents.read_json(epdir / "out/cover_audit.json") or {}
            task = (f"This is the result. Look at {sheet(epdir)} (options 1, 2, 3 from the left, at viewing size). Measured faults:\n" +
                    "\n".join(f"- option {k}: {f}" for k, v in seen.items() for f in v or ["none"]) +
                    "\nImprove cover.json where needed and set `pick`.")
        clean = [int(k) for k, v in seen.items() if not v]
        plan = agents.read_json(file)
        if clean and plan["pick"] not in clean:  # never lead with a cover that measures badly
            pick(epdir, clean[0])
        for k, v in seen.items():
            for f in v:
                agents.note(epdir, "thumbnail", "layout", "cover_fault", f, f"cover {k}")
    except Exception:
        if old is None:
            file.unlink(missing_ok=True)
        else:
            file.write_bytes(old)
        raise
    return purse.spent
