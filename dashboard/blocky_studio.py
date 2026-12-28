"""Blocky Studio: the dashboard side of blocky/make.py.

Reads blocky/series/<slug>/ep<N>/ (script, shots, out/events.jsonl, out/*) and starts make.py runs
as detached processes. The page polls /api/blocky/events to animate what each agent is doing.
"""
from __future__ import annotations

import json
import mimetypes
import os
import re
import signal
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SERIES = Path(os.environ.get("SHORTCLIP_SERIES") or ROOT / "blocky" / "series")
MAKE = ROOT / "blocky" / "make.py"
SLUG = re.compile(r"^[a-z0-9][a-z0-9-]{0,40}$")
FILE_EXT = {".mp4", ".wav", ".png", ".jpg", ".json"}
STAGES = ["voice", "timeline", "look", "audio", "render", "qa", "snap", "cover"]


class StudioError(ValueError):
    pass


def _load(p: Path, default=None):
    try:
        return json.loads(p.read_text())
    except (OSError, ValueError):
        return default


def _alive(pid) -> bool:
    try:
        os.kill(int(pid), 0)
        return True
    except (OSError, TypeError, ValueError):
        return False


def epdir(slug: str, n: int) -> Path:
    if not SLUG.match(slug or "") or not (0 < int(n) < 1000):
        raise StudioError("bad series/episode")
    return SERIES / slug / f"ep{int(n)}"


def run_info(d: Path) -> dict:
    info = _load(d / "out/run.json", {}) or {}
    info["running"] = bool(info.get("pid")) and "ended" not in info and _alive(info.get("pid"))
    if info.get("pid") and "ended" not in info and not info["running"]:
        info.update(ok=False, msg="process stopped", ended=info.get("started"))
    return info


def status_of(d: Path) -> str:
    run = run_info(d)
    if run.get("running"):
        return "writing" if run.get("cmd") in ("new", "direct") else "rendering"
    if not (d / "script.json").exists():
        return "empty"
    qa = _load(d / "out/qa.json", {}) or {}
    if (d / "out/draft.mp4").exists() and qa.get("passed"):
        return "done"
    if run.get("ok") is False:
        return "failed"
    return "approved" if (d / "APPROVED").exists() else "draft"


def list_series() -> list[dict]:
    out = []
    for sd in sorted(p for p in SERIES.iterdir() if p.is_dir() and SLUG.match(p.name)) if SERIES.is_dir() else []:
        bible = _load(sd / "bible.json", {}) or {}
        ch = _load(sd / "channel.json", {}) or {}
        eps = []
        for ed in sorted(sd.glob("ep*"), key=lambda p: int(p.name[2:]) if p.name[2:].isdigit() else 0):
            if not ed.name[2:].isdigit():
                continue
            sc = _load(ed / "script.json", {}) or {}
            eps.append({"n": int(ed.name[2:]), "title": sc.get("title", ""), "status": status_of(ed),
                        "lines": len(sc.get("lines", []))})
        plan = [{"n": e["number"], "title": e["title"], "summary": e.get("summary", "")} for e in bible.get("episodes", [])]
        out.append({"slug": sd.name, "title": bible.get("title") or sd.name, "channel": ch.get("channel", ""),
                    "logline": bible.get("logline", ""), "episodes": eps, "plan": plan,
                    "cast": {k: {"name": v.get("name"), "shirt": v.get("shirt"), "skin": v.get("skin"),
                                 "hat_color": v.get("hat_color")} for k, v in (ch.get("cast") or {}).items()}})
    return out


def episode(slug: str, n: int) -> dict:
    d = epdir(slug, n)
    out = d / "out"
    tl = _load(out / "timeline.json")
    summary = None
    if tl:
        summary = {"duration": tl["duration"], "end_card": tl["end_card"],
                   "lines": [{k: l[k] for k in ("id", "beat", "text", "start", "end", "huss")} for l in tl["lines"]],
                   "huss": tl["huss"], "music": tl["music"], "bounces": len(tl["bounces"])}
    files = {}
    for name in ("draft.mp4", "cover.png", "mix.wav"):
        if (out / name).exists():
            files[name] = int((out / name).stat().st_mtime)
    snaps = sorted(p.name for p in (out / "snaps").glob("*.png")) if (out / "snaps").is_dir() else []
    live = sorted(p.name for p in (out / "live").glob("w*.jpg")) if (out / "live").is_dir() else []
    return {"slug": slug, "n": int(n), "status": status_of(d), "approved": (d / "APPROVED").exists(),
            "script": _load(d / "script.json"), "shots": _load(d / "shots.json"), "timeline": summary,
            "review": _load(d / "review.json"), "look": _load(out / "look.json"), "qa": _load(out / "qa.json"), "run": run_info(d), "files": files, "snaps": snaps, "live": live}


def events(slug: str, n: int, since: int = -1) -> dict:
    """since=-1: the latest run from its run_start; else lines after byte offset `since`."""
    f = epdir(slug, n) / "out/events.jsonl"
    if not f.exists():
        return {"events": [], "offset": 0}
    raw = f.read_bytes()
    if since < 0:
        start = raw.rfind(b'"kind": "run_start"')
        start = raw.rfind(b"\n", 0, start) + 1 if start >= 0 else max(0, len(raw) - 200_000)
        chunk, offset = raw[start:], len(raw)
    else:
        chunk, offset = raw[min(since, len(raw)):], len(raw)
    evs = []
    for line in chunk.decode("utf-8", "replace").splitlines():
        try:
            evs.append(json.loads(line))
        except ValueError:
            continue
    return {"events": evs[-3000:], "offset": offset, "run": run_info(epdir(slug, n))}


def _spawn(d: Path, args: list[str]) -> dict:
    run = run_info(d)
    if run.get("running"):
        raise StudioError("กำลังทำงานอยู่ รอให้เสร็จหรือกดหยุดก่อน")
    (d / "out").mkdir(parents=True, exist_ok=True)
    log = (d / "out/run.log").open("a")
    if os.environ.get("SHORTCLIP_DASH_NOLAUNCH"):
        return {"ok": True, "dry_run": args}
    proc = subprocess.Popen([sys.executable, "-u", str(MAKE), *args], cwd=ROOT, env=os.environ.copy(),
                            start_new_session=True, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
    # make.py writes run.json itself; write a placeholder now so the page shows "running" at once
    (d / "out/run.json").write_text(json.dumps({"pid": proc.pid, "cmd": args[0], "started": time.time(), "stages": []}))
    return {"ok": True, "pid": proc.pid}


def action(slug: str, n: int, act: str, body: dict) -> dict:
    d = epdir(slug, n)
    if act == "new":
        if (d / "script.json").exists() and not body.get("overwrite"):
            raise StudioError(f"EP.{n} มีบทแล้ว")
        d.mkdir(parents=True, exist_ok=True)
        args = ["new", "--series", slug, "--ep", str(n), "--idea", str(body.get("idea", ""))[:400]]
        if body.get("model"):
            args += ["--model", re.sub(r"[^a-zA-Z0-9.\-_\[\]]", "", str(body["model"]))[:60]]
        return _spawn(d, args)
    if not (d / "script.json").exists():
        raise StudioError("ยังไม่มีบท")
    if act == "check":
        return _spawn(d, ["check", str(d)])
    if act == "approve":
        p = subprocess.run([sys.executable, str(MAKE), "approve", str(d)], cwd=ROOT, capture_output=True, text=True, timeout=60)
        if p.returncode:
            raise StudioError((p.stdout + p.stderr).strip()[-600:] or "gate failed")
        return {"ok": True}
    if act == "unapprove":
        (d / "APPROVED").unlink(missing_ok=True)
        return {"ok": True}
    if act == "build":
        only = body.get("only")
        args = ["build", str(d)]
        if only:
            if only not in STAGES:
                raise StudioError("unknown stage")
            args += ["--only", only]
        return _spawn(d, args)
    if act == "stop":
        run = run_info(d)
        if not run.get("running"):
            return {"ok": True, "msg": "ไม่มีงานที่รันอยู่"}
        try:
            os.killpg(os.getpgid(int(run["pid"])), signal.SIGTERM)
        except (OSError, ValueError):
            pass
        with (d / "out/events.jsonl").open("a") as f:
            f.write(json.dumps({"t": time.time(), "kind": "run_end", "ok": False, "msg": "หยุดโดยผู้ใช้"}, ensure_ascii=False) + "\n")
        info = _load(d / "out/run.json", {}) or {}
        info.update(ended=time.time(), ok=False, msg="หยุดโดยผู้ใช้")
        (d / "out/run.json").write_text(json.dumps(info))
        return {"ok": True}
    raise StudioError("unknown action")


def file_path(slug: str, n: int, rel: str) -> Path:
    d = (epdir(slug, n) / "out").resolve()
    p = (d / rel).resolve()
    if d not in p.parents or p.suffix.lower() not in FILE_EXT or not p.is_file():
        raise StudioError("not found")
    return p


def send_file(handler, p: Path):
    size = p.stat().st_size
    start, end, status = 0, size - 1, 200
    rng = handler.headers.get("Range")
    m = re.fullmatch(r"bytes=(\d*)-(\d*)", rng or "")
    if m and (m.group(1) or m.group(2)):
        if m.group(1):
            start = int(m.group(1))
            end = min(int(m.group(2)) if m.group(2) else end, end)
        else:
            start = max(0, size - int(m.group(2)))
        status = 206
    if start > end:
        handler.send_response(416)
        handler.send_header("Content-Range", f"bytes */{size}")
        handler.end_headers()
        return
    handler.send_response(status)
    handler.send_header("Content-Type", mimetypes.guess_type(p.name)[0] or "application/octet-stream")
    handler.send_header("Content-Length", str(end - start + 1))
    handler.send_header("Accept-Ranges", "bytes")
    handler.send_header("Cache-Control", "no-store")
    if status == 206:
        handler.send_header("Content-Range", f"bytes {start}-{end}/{size}")
    handler.end_headers()
    with p.open("rb") as fh:
        fh.seek(start)
        left = end - start + 1
        while left:
            chunk = fh.read(min(1 << 20, left))
            if not chunk:
                break
            handler.wfile.write(chunk)
            left -= len(chunk)
