"""What the channel has learned: settings ("knobs") and rules every agent must follow.

The loop may only change this data file, never code or skills. Every change is written to `history`
with the reason, so it can be read and undone. Lives in blocky/series/<slug>/loop/playbook.json.
"""
from __future__ import annotations

import copy
import json
import time
from pathlib import Path

STAGES = ("writer", "critic", "director", "look", "packager", "thumbnail")
MAX_RULES = 12  # per agent: a long list of rules is a list nobody follows

# One knob = one thing the loop may change. `metric` decides whether the change was good; `margin` is how much
# better the median must be. View counts jump around far more than retention, so they need a bigger win.
KNOBS = {
    "opening": {"default": "title", "metric": "hold3", "margin": 0.08, "fixes": "hook", "options": {
        "title": "Line 1 reads the show name and the episode name aloud.",
        "action": "Line 1 is already the story: a spoken shock, threat or demand. Do NOT read the show name aloud; the title card shows it."}},
    "hook_type": {"default": "free", "metric": "hold3", "margin": 0.08, "fixes": "hook", "options": {
        "free": "Choose the hook_type that fits the story.",
        "countdown": "hook_type must be countdown: a visible deadline in the first lines.",
        "forbidden": "hook_type must be forbidden: open with the one thing you must not do.",
        "midscene": "hook_type must be midscene: open in the middle of the worst moment.",
        "lie": "hook_type must be lie: open with a statement the viewer can tell is false."}},
    "length": {"default": "60", "metric": "avg_seconds", "margin": 0.08, "fixes": "ending", "options": {
        "60": "16–20 lines, finished video 50–70 seconds.",
        "45": "12–15 lines, finished video 36–52 seconds. Drop side jokes, keep one trick."}},
    "twist_at": {"default": "late", "metric": "finish", "margin": 0.10, "fixes": "ending", "options": {
        "late": "The twist starts at about 70% of the lines.",
        "early": "The twist starts before 60% of the lines, and a second smaller surprise comes in the cliff."}},
    "spoken_lines": {"default": "some", "metric": "avg_percent", "margin": 0.08, "fixes": "middle", "options": {
        "some": "4–7 lines are spoken by characters.",
        "many": "At least 8 lines are spoken by characters; the narrator only links them."}},
    "title_style": {"default": "free", "metric": "views", "margin": 0.30, "fixes": "reach", "options": {
        "free": "Choose the best title.",
        "number": "The YouTube title must contain a number.",
        "question": "The YouTube title must be a question.",
        "warning": "The YouTube title must be a short warning."}},
    "publish_hour": {"default": "19", "metric": "views", "margin": 0.30, "fixes": "reach", "options": {
        "12": "Publish at 12:00.", "17": "Publish at 17:00.", "19": "Publish at 19:00.", "21": "Publish at 21:00."}},
}
WRITER_KNOBS = ("opening", "hook_type", "length", "twist_at", "spoken_lines")
LIMITS = {"60": {"lines": (15, 21), "seconds": (50, 70)}, "45": {"lines": (12, 16), "seconds": (36, 52)}}


def defaults() -> dict:
    return {k: v["default"] for k, v in KNOBS.items()}


def empty() -> dict:
    return {"version": 1, "knobs": defaults(), "rules": [], "experiment": None, "tested": [], "history": []}


def path_of(series_dir: Path) -> Path:
    return Path(series_dir) / "loop" / "playbook.json"


def load(series_dir: Path) -> dict:
    try:
        pb = json.loads(path_of(series_dir).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return empty()
    return {**empty(), **pb, "knobs": {**defaults(), **pb.get("knobs", {})}}


def save(series_dir: Path, pb: dict) -> None:
    p = path_of(series_dir)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(pb, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    tmp.replace(p)


def change(pb: dict, what: str, why: str, now: float | None = None, **detail) -> None:
    pb["version"] += 1
    pb["history"].append({"t": round(now or time.time()), "version": pb["version"], "what": what, "why": why, **detail})


# ---------------------------------------------------------------- rules

def active_rules(pb: dict, agent: str | None = None) -> list[dict]:
    return [r for r in pb["rules"] if r["status"] == "active" and agent in (None, r["agent"])]


def add_rule(pb: dict, agent: str, text: str, source: str, evidence: list, episode: int, key: str = "", now=None) -> dict | None:
    text = " ".join(str(text).split())
    if agent not in STAGES or not 8 <= len(text) <= 240:
        return None
    for r in pb["rules"]:
        if r["status"] == "active" and key and r.get("key") == key:  # the old wording did not work: replace it
            r["status"] = "replaced"
    mine = active_rules(pb, agent)
    if len(mine) >= MAX_RULES:  # make room: the oldest rule nobody has broken lately, never one from the owner
        quiet = sorted((r for r in mine if r["source"] != "owner"), key=lambda r: (r.get("last_broken", 0), r["since_ep"]))
        if not quiet:
            return None
        quiet[0]["status"] = "retired"
    rule = {"id": f"r{len(pb['rules']) + 1}", "agent": agent, "text": text, "source": source, "key": key,
            "evidence": evidence[:8], "since_ep": episode, "repeats": 0, "last_broken": 0, "status": "active"}
    pb["rules"].append(rule)
    change(pb, f"rule for {agent}: {text}", f"{source}: " + "; ".join(map(str, evidence[:3])), now, rule=rule["id"])
    return rule


# ---------------------------------------------------------------- per episode

def episode_flow(epdir: Path) -> dict:
    """epN/flow.json freezes the settings an episode was planned with; absent = made by hand, nothing enforced."""
    try:
        return json.loads((Path(epdir) / "flow.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def limits(epdir: Path) -> dict:
    return LIMITS[episode_flow(epdir).get("knobs", {}).get("length", "60")]


def prompt_for(agent: str, epdir: Path) -> str:
    """The part of the playbook one agent must follow, as text for its prompt."""
    pb, knobs = load(Path(epdir).parent), episode_flow(epdir).get("knobs", {})
    names = {"writer": WRITER_KNOBS, "critic": WRITER_KNOBS, "packager": ("title_style",)}.get(agent, ())
    out = []
    lines = [f"- {KNOBS[k]['options'][knobs[k]]}" for k in names if knobs.get(k) in KNOBS[k]["options"]]
    if lines:
        out.append("## Settings for this episode (they override the skill where they differ)\n" + "\n".join(lines))
    rules = active_rules(pb, agent)
    if rules:
        out.append("## Rules this channel learned from its own mistakes and viewers\nBreaking one again is the worst fault you can make.\n"
                   + "\n".join(f"- [{r['id']}] {r['text']}" for r in rules))
    return "\n\n".join(out)


def knob_problems(script: dict, knobs: dict, show: str = "") -> list[str]:
    """Settings a machine can check, so an experiment really tests what it says it tests."""
    p, lines = [], script["lines"]
    if knobs.get("hook_type", "free") not in ("free", script.get("hook_type")):
        p.append(f"playbook: hook_type must be {knobs['hook_type']}")
    if show and knobs.get("opening") == "action" and show.replace(" ", "") in lines[0]["text"].replace(" ", ""):
        p.append("playbook: line 1 must not read the show name aloud (opening = action)")
    first = next((i for i, l in enumerate(lines) if l["beat"] == "twist"), len(lines))
    if knobs.get("twist_at") == "early" and first / len(lines) >= 0.6:
        p.append(f"playbook: the twist starts at line {first + 1} of {len(lines)}, must start before 60%")
    if knobs.get("spoken_lines") == "many" and sum(bool(l.get("voice")) for l in lines) < 8:
        p.append("playbook: at least 8 lines must be spoken by characters (voice)")
    return p


def snapshot(pb: dict) -> dict:
    return copy.deepcopy(pb)
