"""The Autopilot page: what the loop is doing, what waits for the owner, what it learned.

Reads blocky/series/<slug>/loop/ and sends the owner's buttons through autopilot.command().
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path

from dashboard import blocky_studio as bs

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "blocky"))

import autopilot  # noqa: E402
from pipeline import learn, playbook, youtube  # noqa: E402

COMMANDS = ("approve", "reject", "retry", "skip", "video", "mode", "pause", "resume", "budget", "drop_rule")


def series_dir(slug: str) -> Path:
    if not bs.SLUG.match(slug or "") or not (bs.SERIES / slug / "channel.json").exists():
        raise bs.StudioError("not found")
    return bs.SERIES / slug


def _events(d: Path, n: int = 80) -> list[dict]:
    try:
        lines = (d / "loop/events.jsonl").read_text(encoding="utf-8").splitlines()[-n:]
    except OSError:
        return []
    return [json.loads(x) for x in lines if x.startswith("{")][::-1]


def _beats(d: Path) -> list[dict]:
    """Where each beat of a finished video starts and ends, for the retention chart."""
    tl, out = bs._load(d / "out/timeline.json"), []
    for l in (tl or {}).get("lines", []):
        if not out or out[-1]["beat"] != l["beat"]:
            out.append({"beat": l["beat"], "from": round(l["start"] / tl["duration"], 4)})
    return out


def state(slug: str) -> dict:
    d = series_dir(slug)
    pilot = autopilot.Autopilot(d, ROOT)
    s, pb, bible = pilot.store.read(), playbook.load(d), pilot.bible()
    now, plan = time.time(), {e["number"]: e for e in bible.get("episodes", [])}
    eps = []
    for n in sorted(s["episodes"], key=int):
        e, ed = s["episodes"][n], d / f"ep{n}"
        row = {"n": int(n), "title": (plan.get(int(n)) or {}).get("title", ""), "has_video": (ed / "out/draft.mp4").exists(),
               **{k: e.get(k) for k in ("node", "status", "needs", "error", "until", "cost", "test", "tries", "url", "publish_at",
                                        "package", "result", "video_id", "skipped", "upload", "started", "knobs")}}
        if e["status"] == "human" and e["node"] == "ok_clip":
            row["warnings"] = pilot.not_ready_for_public(int(n))
        if e["status"] == "human" and e["node"] in ("write", "ok_script"):
            row["script"] = [{"id": l["id"], "beat": l["beat"], "text": l["text"], "voice": l.get("voice", "")}
                             for l in (bs._load(ed / "script.json") or {}).get("lines", [])]
        if e.get("result"):
            row["beats"] = _beats(ed)
        eps.append(row)
    acc = pilot.hands.acc
    yt = acc.status()["youtube"]
    return {"slug": slug, "title": bible.get("title") or slug, "note": bible.get("logline", ""), "now": now, "running": autopilot.is_running(d),
            "paused": s["paused"], "config": s["config"], "spent": round(sum(x["usd"] for x in s["spend"] if x["t"] > now - 30 * 86400), 2),
            "episodes": eps, "analysis": s["analysis"], "events": _events(d), "mistakes": bs._load(d / "loop/mistakes.json", []),
            "playbook": {"version": pb["version"], "knobs": pb["knobs"], "rules": playbook.active_rules(pb), "experiment": pb["experiment"],
                         "tested": pb["tested"], "history": pb["history"][-40:][::-1]},
            "knob_text": {k: v["options"] for k, v in playbook.KNOBS.items()}, "metric_text": learn.METRIC_TH, "target": learn.TARGET,
            "need": {"baseline": learn.BASELINE, "test": learn.TEST, "min_views": learn.MIN_VIEWS},
            "youtube": {"connected": yt["connected"], "stats": youtube.can_read_stats(acc), "account": yt["account"].get("title") or ""},
            "planned": [{"n": n, "title": e["title"]} for n, e in sorted(plan.items()) if str(n) not in s["episodes"]]}


def act(slug: str, what: str, body: dict) -> dict:
    d = series_dir(slug)
    if what == "start":
        if autopilot.is_running(d):
            raise bs.StudioError("กำลังทำงานอยู่แล้ว")
        if os.environ.get("SHORTCLIP_DASH_NOLAUNCH"):
            return {"ok": True, "dry_run": True}
        autopilot.command(d, "resume")
        with (d / "loop/runner.log").open("a") as log:
            subprocess.Popen([sys.executable, "-u", str(ROOT / "blocky/autopilot.py"), "run", slug], cwd=ROOT, env=os.environ.copy(),
                             start_new_session=True, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
        return {"ok": True}
    if what not in COMMANDS:
        raise bs.StudioError("not found")
    ep = int(body["ep"]) if str(body.get("ep", "")).isdigit() else None
    kw = {k: body[k] for k in ("note", "target", "remember", "video_id", "mode", "usd", "rule") if k in body}
    try:
        return {"ok": True, "msg": autopilot.command(d, what, ep, **kw)}
    except (ValueError, TypeError) as exc:
        raise bs.StudioError(str(exc)) from exc
