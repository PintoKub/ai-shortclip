"""The Autopilot page: what the loop is doing, what waits for the owner, what it learned.

Reads blocky/series/<slug>/loop/ and sends the owner's buttons through autopilot.command().
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

from dashboard import blocky_studio as bs

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "blocky"))

import autopilot  # noqa: E402
from pipeline import covers, learn, playbook, youtube  # noqa: E402
from shortclip import external, providers  # noqa: E402

COMMANDS = ("approve", "reject", "retry", "skip", "video", "mode", "pause", "resume", "budget", "drop_rule", "cover", "channel", "schedule")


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


def _plain(channel: dict, data):
    """A channel whose stories stand alone has no episodes: say "story n" to the owner."""
    return json.loads(re.sub(r"EP\.(?=\d)", "เรื่องที่ ", json.dumps(data, ensure_ascii=False))) if channel.get("standalone") else data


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
            cov = covers.load(ed)
            row["covers"] = {"pick": cov["pick"], "ideas": [o.get("idea", "") for o in cov["options"]], "v": int((ed / "out/cover_1.png").stat().st_mtime)} if cov and (ed / "out/cover_3.png").exists() else None
            row["warnings"] = pilot.not_ready_for_public(int(n))
        if e["status"] == "human" and e["node"] in ("write", "ok_script"):
            row["script"] = [{"id": l["id"], "beat": l["beat"], "text": l["text"], "voice": l.get("voice", "")}
                             for l in (bs._load(ed / "script.json") or {}).get("lines", [])]
        if e.get("result"):
            row["beats"] = _beats(ed)
        eps.append(row)
    acc = pilot.hands.acc
    yt = acc.status()["youtube"]
    return _plain(pilot.channel, {"slug": slug, "standalone": bool(pilot.channel.get("standalone")), "title": bible.get("title") or slug, "note": bible.get("logline", ""), "now": now, "running": autopilot.is_running(d),
            "paused": s["paused"], "config": s["config"], "spent": round(sum(x["usd"] for x in s["spend"] if x["t"] > now - 30 * 86400), 2),
            "episodes": eps, "analysis": s["analysis"], "events": _events(d), "mistakes": bs._load(d / "loop/mistakes.json", []),
            "playbook": {"version": pb["version"], "knobs": pb["knobs"], "rules": playbook.active_rules(pb), "experiment": pb["experiment"],
                         "tested": pb["tested"], "history": pb["history"][-40:][::-1]},
            "knob_text": {k: v["options"] for k, v in playbook.KNOBS.items()}, "metric_text": learn.METRIC_TH, "target": learn.TARGET,
            "need": {"baseline": learn.BASELINE, "test": learn.TEST, "min_views": learn.MIN_VIEWS},
            "youtube": {"connected": yt["connected"], "stats": youtube.can_read_stats(acc), "account": yt["account"].get("name") or "", "id": yt["account"].get("id") or ""},
            "calendar": pilot.calendar(), "planned": [{"n": n, "title": e["title"]} for n, e in sorted(plan.items()) if str(n) not in s["episodes"]]})


ROLES = ("research", "writer", "critic", "director", "look", "packager", "thumbnail", "analyst")  # the agents of this loop


def models(root: Path = ROOT) -> dict:
    m = external.load_models(root)
    return {"providers": providers.status(root), "choices": m["choices"], "ability": providers.ABILITY_TH,
            "roles": [{"role": r, "label": m["roles"].get(r, r), "model": m.get(r) or m["default"], "needs": providers.NEEDS[r],
                       "missing": {c["id"]: providers.missing_for(r, c["id"], root) for c in m["choices"] if ":" in c["id"]}} for r in ROLES]}


def models_act(body: dict, root: Path = ROOT) -> dict:
    what, model = str(body.get("do", "")), str(body.get("model", ""))[:160]
    try:
        if what == "fetch":
            return {"ok": True, "ids": providers.fetch(str(body.get("provider", "")), root)[:5000]}
        if what == "add":
            providers.add(model, body.get("price_in"), body.get("price_out"), root)
        elif what == "test":
            return {"ok": True, "result": providers.test(model, root)}
        elif what == "use":
            if body.get("role") not in ROLES:
                raise ValueError("unknown agent")
            external.set_models(root, {body["role"]: model})
        else:
            raise bs.StudioError("not found")
    except ValueError as exc:
        raise bs.StudioError(str(exc)) from exc
    except OSError as exc:  # requests' errors are OSErrors: provider not reachable
        raise bs.StudioError(f"ติดต่อผู้ให้บริการไม่ได้: {type(exc).__name__}") from exc
    return {"ok": True, "msg": "บันทึกแล้ว"}


STEP_TH = {"plan": "วางแผน", "research": "ค้นข้อมูล", "write": "เขียนบท", "ok_script": "บท", "build": "สร้างคลิป", "package": "ตั้งชื่อและทำปก", "ok_clip": "คลิป",
           "publish": "อัปขึ้น YouTube", "live": "ตรวจการเผยแพร่", "measure": "อ่านสถิติ"}


def with_loop(series: list[dict]) -> list[dict]:
    """Tells the Studio which story each loop works on, so its page can follow along."""
    for s in series:
        d = bs.SERIES / s["slug"]
        st = bs._load(d / "loop/state.json", {}) or {}
        on = autopilot.is_running(d)
        now = [(int(n), e) for n, e in (st.get("episodes") or {}).items() if on and e.get("status") == "running"]
        s["standalone"] = bool((bs._load(d / "channel.json", {}) or {}).get("standalone"))
        s["loop"] = {"on": on, "paused": st.get("paused", ""), "ep": now[0][0] if now else None,
                     "step": STEP_TH.get(now[0][1]["node"], "") if now else "",
                     "waiting": sum(e.get("status") in ("human", "stuck") for e in (st.get("episodes") or {}).values())}
    return series


def _launch(d: Path) -> None:
    with (d / "loop/runner.log").open("a") as log:
        subprocess.Popen([sys.executable, "-u", str(ROOT / "blocky/autopilot.py"), "run", d.name], cwd=ROOT, env=os.environ.copy(),
                         start_new_session=True, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)


def resume_loops() -> list[str]:
    """When the dashboard starts: bring back the loops the owner had started (a reboot or a service restart ends them)."""
    if os.environ.get("SHORTCLIP_DASH_NOLAUNCH"):
        return []
    out = []
    for f in sorted(bs.SERIES.glob("*/loop/state.json")):
        d = f.parents[1]
        if bs.SLUG.match(d.name) and (d / "channel.json").exists() and autopilot.Store(d).read().get("started") and not autopilot.is_running(d):
            _launch(d)
            out.append(d.name)
    return out


def act(slug: str, what: str, body: dict) -> dict:
    d = series_dir(slug)
    if what == "start":
        if autopilot.is_running(d):
            raise bs.StudioError("กำลังทำงานอยู่แล้ว")
        if os.environ.get("SHORTCLIP_DASH_NOLAUNCH"):
            return {"ok": True, "dry_run": True}
        autopilot.command(d, "resume")
        with autopilot.Store(d).edit() as s:
            s["started"] = True
        _launch(d)
        return {"ok": True}
    if what not in COMMANDS:
        raise bs.StudioError("not found")
    ep = int(body["ep"]) if str(body.get("ep", "")).isdigit() else None
    kw = {k: body[k] for k in ("note", "target", "remember", "video_id", "mode", "usd", "rule", "pick", "days", "hour") if k in body}
    if what == "channel":  # the one that is connected, never one named by the request
        yt = autopilot.Autopilot(d, ROOT).hands.acc.status()["youtube"]
        kw = {"channel_id": yt["connected"] and yt["account"].get("id"), "channel_name": yt["account"].get("name") or ""}
    try:
        return _plain(autopilot.Autopilot(d, ROOT).channel, {"ok": True, "msg": autopilot.command(d, what, ep, **kw)})
    except (ValueError, TypeError) as exc:
        raise bs.StudioError(str(exc)) from exc
