#!/usr/bin/env python3
"""Autopilot: the loop that runs one blocky channel.

  plan → research → write ⇄ critic → [you: script] → build (voice, Visual QA, render) → package
       → [you: clip] → publish (private, scheduled) → live → measure → learn ─┐
    ▲                                                                         │
    └──────────── playbook: rules + settings, changed only on evidence ◀──────┘

  python3 blocky/autopilot.py run    scam-town            # keep going (also: the Autopilot page, or docker compose)
  python3 blocky/autopilot.py tick   scam-town            # do what can be done now, then exit (for cron)
  python3 blocky/autopilot.py status scam-town
  python3 blocky/autopilot.py approve scam-town 1         # the thing EP.1 is waiting for
  python3 blocky/autopilot.py reject  scam-town 1 --target script|shots --note "..." [--remember]
  python3 blocky/autopilot.py trial   scam-town 1         # upload one approved clip, private, without a publishing time
  python3 blocky/autopilot.py mode   scam-town both|clip|none
  python3 blocky/autopilot.py pause|resume|retry|skip ...

Everything is in blocky/series/<slug>/loop/: state.json (where each episode is), playbook.json (what was learned),
mistakes.json (what went wrong), events.jsonl (what happened). Killing the process at any point is safe.
"""
from __future__ import annotations

import argparse
import datetime as dt
import fcntl
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from contextlib import contextmanager
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(HERE))

from pipeline import agents, covers, learn, playbook, tts, validate, youtube  # noqa: E402
from pipeline.events import Events  # noqa: E402
from shortclip.publish import Accounts, PublishError  # noqa: E402

NODES = ["plan", "research", "write", "ok_script", "build", "package", "ok_clip", "publish", "live", "measure", "done"]
DAY = 86400
MODES = {"both": "you approve the script and the finished clip", "clip": "you approve the finished clip only",
         "none": "no approval; clips go up private and scheduled at least 12 h ahead"}
QUOTA = re.compile(r"(?:usage|session|weekly|5-hour|opus|sonnet) limit|hit your (?:\w+ )?limit|limit reached|rate.?limit|out of extra usage", re.I)
DAY_TH = {"mon": "จันทร์", "tue": "อังคาร", "wed": "พุธ", "thu": "พฤหัส", "fri": "ศุกร์", "sat": "เสาร์", "sun": "อาทิตย์"}
CONFIG = {"mode": "clip", "days": ["thu", "fri", "sat"], "tz": "Asia/Bangkok", "buffer": 2, "month_usd": 40.0}
WEEK = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
TRIES = 3


class Wait(Exception):
    """Not an error: try again later, and tell the owner if they can do something about it."""

    def __init__(self, seconds: float, needs: str = ""):
        super().__init__(needs)
        self.seconds, self.needs = seconds, needs


class Ask(Exception):
    """Only the owner can decide this."""


class GoBack(Exception):
    """The episode returns to an earlier node with a note."""

    def __init__(self, node: str, note: str):
        super().__init__(note)
        self.node, self.note = node, note


# ---------------------------------------------------------------- state

class Store:
    """state.json, changed only inside `edit()`: a short lock, so buttons work while an episode renders."""

    def __init__(self, series_dir: Path):
        self.dir = Path(series_dir) / "loop"
        self.path = self.dir / "state.json"

    def read(self) -> dict:
        s = agents.read_json(self.path) or {}
        return {"episodes": {}, "harvest": {}, "spend": [], "fails": 0, "paused": "", "asked": {}, "analysis": None,
                "learned_from": 0, **s, "config": {**CONFIG, **s.get("config", {})}}

    @contextmanager
    def edit(self):
        self.dir.mkdir(parents=True, exist_ok=True)
        with (self.dir / ".lock").open("w") as lk:
            fcntl.flock(lk, fcntl.LOCK_EX)
            s = self.read()
            before = json.dumps(s, ensure_ascii=False)
            yield s
            after = json.dumps(s, ensure_ascii=False)
            if after != before or not self.path.exists():
                tmp = self.path.with_suffix(".tmp")
                tmp.write_text(after + "\n", encoding="utf-8")
                tmp.replace(self.path)

    def event(self, msg: str, now: float, **kw) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        with (self.dir / "events.jsonl").open("a", encoding="utf-8") as f:
            f.write(json.dumps({"t": round(now), "msg": msg, **kw}, ensure_ascii=False) + "\n")


def next_slot(after: float, days: list[str], hour: int, tz: str) -> float:
    zone = ZoneInfo(tz)
    d = dt.datetime.fromtimestamp(after, zone)
    for i in range(8):
        c = (d + dt.timedelta(days=i)).replace(hour=hour, minute=0, second=0, microsecond=0)
        if WEEK[c.weekday()] in days and c.timestamp() > after:
            return c.timestamp()
    raise ValueError("no publishing day configured")


# ---------------------------------------------------------------- hands: everything that costs money or leaves this machine

FACT = {"type": "object", "properties": {"claim": {"type": "string"}, "url": {"type": "string"}, "kind": {"type": "string", "enum": ["case", "advice", "other"]}},
        "required": ["claim", "url"]}
CASE = {"type": "object", "properties": {**{k: {"type": "string"} for k in ("where", "year", "what", "status")}, "sources": {"type": "array", "items": {"type": "string"}}},
        "required": ["where", "year", "what", "status", "sources"]}
TOPIC = {"type": "object", "properties": {**{k: {"type": "string"} for k in ("title", "summary", "warning", "disguise", "cliff")}, "case": CASE},
         "required": ["title", "summary", "warning", "disguise", "cliff"]}
RESEARCH = {"type": "object", "properties": {"facts": {"type": "array", "items": FACT}, "problem": {"type": "string"}, "notes": {"type": "string"},
                                             "topics": {"type": "array", "items": TOPIC}}, "required": ["facts", "problem", "topics"]}
PACKAGE = {"type": "object", "properties": {"title": {"type": "string"}, "description": {"type": "string"},
                                            "tags": {"type": "array", "items": {"type": "string"}}}, "required": ["title", "description", "tags"]}
LESSON = {"type": "object", "properties": {"key": {"type": "string"}, "rule": {"type": "string"}}, "required": ["key", "rule"]}
ANALYSIS = {"type": "object", "properties": {"rules": {"type": "array", "items": LESSON}, "knob": {"type": "string"}, "value": {"type": "string"},
                                             "why": {"type": "string"}, "diagnosis": {"type": "string"}},
            "required": ["rules", "knob", "value", "why", "diagnosis"]}


class Hands:
    def __init__(self, root: Path, series_dir: Path):
        self.root, self.sdir = Path(root), Path(series_dir)
        self.acc = Accounts(self.root)
        self.notes = ""  # what the last research wants the writer to be careful with

    def _make(self, epdir: Path, *args) -> str:
        """Run make.py as its own process, so a crash there cannot take the loop down."""
        log = epdir / "out/run.log"
        log.parent.mkdir(parents=True, exist_ok=True)
        p = subprocess.run([sys.executable, "-u", str(HERE / "make.py"), *map(str, args)], cwd=ROOT, text=True,
                           stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        with log.open("a", encoding="utf-8") as f:
            f.write(p.stdout)
        if p.returncode:
            raise RuntimeError(p.stdout.strip()[-700:] or f"make.py exited {p.returncode}")
        return p.stdout

    def _ask(self, epdir: Path, stage: str, skill: str, task: str, schema: dict, tools: str = "", cap: float = 0.6) -> dict:
        ev = Events(epdir)
        return agents.run(ev, stage, skill, task, epdir, agents.Purse(cap), tools=tools, schema=schema, turns=25)

    def research(self, epdir: Path, plan: dict, known: list[dict], want_topics: int, disguises: list[str],
                 real_cases: bool = False) -> tuple[list[dict], str, list[dict]]:
        r = self._ask(epdir, "research", "clip-research", json.dumps({
            "today": dt.date.today().isoformat(), "episode": plan, "facts_needed": bool(plan), "new_topics_wanted": want_topics,
            "topics_already_in_plan": [f"{t['title']}: {t.get('warning', '')}" for t in known], "disguises": disguises,
            "real_cases": real_cases},
            ensure_ascii=False), RESEARCH, tools="WebSearch", cap=0.8)
        real = [f for f in r["answer"]["facts"] if f["url"] in r["urls"]]  # an address the search never returned is made up
        self.notes = r["answer"].get("notes", "")
        topics = r["answer"]["topics"]
        if real_cases:  # a new case nobody can look up is not a real case
            for t in topics:
                t["case"] = {**t.get("case", {}), "sources": [u for u in t.get("case", {}).get("sources", []) if u in r["urls"]]}
            topics = [t for t in topics if len({validate.site(u) for u in t["case"]["sources"]}) >= 2]
        return real, r["answer"]["problem"], topics

    def write(self, epdir: Path, note: str) -> None:
        extra = ["--revise", note] if note and (epdir / "script.json").exists() else ["--idea", note] if note else []
        self._make(epdir, "new", "--series", self.sdir.name, "--ep", epdir.name[2:], "--rounds", 3, "--strict", *extra)

    def direct(self, epdir: Path, note: str) -> None:
        self._make(epdir, "direct", epdir, *(["--note", note] if note else []))

    def build(self, epdir: Path) -> None:
        self._make(epdir, "build", epdir, *([] if (epdir / "APPROVED").exists() else ["--force"]))

    def cover(self, epdir: Path, note: str = "") -> None:
        self._make(epdir, "cover", epdir, *(["--note", note] if note else []))

    def package(self, epdir: Path, facts: dict) -> dict:
        return self._ask(epdir, "packager", "clip-packager", json.dumps(facts, ensure_ascii=False), PACKAGE)["answer"]

    def analyse(self, payload: dict) -> dict:
        return self._ask(self.sdir / "loop", "analyst", "clip-analyst", json.dumps(payload, ensure_ascii=False), ANALYSIS)["answer"]

    def cost(self, where: Path) -> float:
        p = where / "out/agent_costs.jsonl"
        return sum(json.loads(l)["cost_usd"] for l in p.read_text().splitlines()) if p.exists() else 0.0

    def connected(self) -> bool:
        return bool(self.acc.status()["youtube"]["connected"])

    def channel(self) -> dict:
        return youtube.channel(self.acc)

    def upload(self, epdir: Path, options: dict, save) -> None:
        youtube.LoopPoster(self.root, self.acc, save).upload(epdir / "out/draft.mp4", options)

    def thumbnail(self, epdir: Path, video_id: str) -> str:
        return youtube.set_cover(self.root, self.acc, video_id, epdir / "out/cover.png")

    def video(self, video_id: str) -> dict | None:
        return youtube.video_status(self.acc, video_id)

    def stats(self, video_id: str, published: float):
        if not youtube.can_read_stats(self.acc):
            raise Wait(DAY / 4, "เชื่อมบัญชี YouTube ใหม่หนึ่งครั้ง เพื่อให้สิทธิ์อ่านสถิติ")
        return youtube.fetch_stats(self.acc, video_id, published)


# ---------------------------------------------------------------- the loop

class Autopilot:
    def __init__(self, series_dir: Path, root: Path = ROOT, now=time.time, hands=None):
        self.sdir, self.now = Path(series_dir), now
        self.store = Store(self.sdir)
        self.hands = hands or Hands(root, self.sdir)
        self.channel = agents.read_json(self.sdir / "channel.json") or {}
        self._sizes: dict = {}

    # ---- helpers
    def bible(self) -> dict:
        return agents.read_json(self.sdir / "bible.json") or {}

    def epdir(self, n) -> Path:
        return self.sdir / f"ep{n}"

    def plan_of(self, n: int) -> dict | None:
        return next((e for e in self.bible().get("episodes", []) if e["number"] == n), None)

    def say(self, msg: str, **kw) -> None:
        self.store.event(msg, self.now(), **kw)

    def results(self, s: dict) -> dict[int, dict]:
        return {int(n): e["result"] for n, e in s["episodes"].items() if e.get("result")}

    def not_ready_for_public(self, n: int) -> list[str]:
        """Why this clip may not be published without a person looking. Empty = clean."""
        out, d = [], self.epdir(n) / "out"
        if self.channel.get("voice", {}).get("engine") not in tts.LICENSED:
            out.append("เสียงพากย์ตัวนี้ไม่มีไลเซนส์เชิงพาณิชย์ (ตั้ง voice.engine เป็น local หรือ gcloud)")
        if not (agents.read_json(d / "qa.json") or {}).get("passed"):
            out.append("QA วิดีโอไม่ผ่าน")
        look = agents.read_json(d / "look.json")
        if self.channel.get("visual_qa") and (look is None or look.get("open")):
            out.append(f"Visual QA ยังเหลือ {len((look or {}).get('open') or [])} จุด" if look else "ยังไม่ผ่าน Visual QA")
        if not agents.review_passes(agents.read_json(self.epdir(n) / "review.json")):
            out.append("นักวิจารณ์ยังไม่ให้ผ่าน")
        return out

    # ---- start: take over episodes that already exist
    def adopt(self) -> None:
        with self.store.edit() as s:
            for d in sorted(self.sdir.glob("ep*"), key=lambda p: p.name):
                n = d.name[2:]
                if not n.isdigit() or n in s["episodes"] or not (d / "script.json").exists():
                    continue
                node = "ok_script" if (d / "shots.json").exists() else "write"
                s["episodes"][n] = {"node": node, "status": "ready", "tries": 0, "knobs": playbook.episode_flow(d).get("knobs", {}),
                                    "note": "", "history": []}
                look = agents.read_json(d / "out/look.json")
                if look and look.get("rounds") and not (d / "out/mistakes.jsonl").exists():
                    for f in look["rounds"][0]:
                        agents.note(d, "director", "look", f["kind"], f.get("detail", ""), f["line"])
                self.say(f"รับ EP.{n} ที่มีอยู่แล้วเข้าลูป", ep=int(n))

    # ---- one pass
    def tick(self) -> dict:
        """Do one unit of work. → {"did": text or "", "sleep": seconds until something may be ready}."""
        self.adopt()
        self.harvest()
        s = self.store.read()
        if s["paused"]:
            return {"did": "", "sleep": 300}
        did = self.learn(s)
        if did:
            return {"did": did, "sleep": 0}
        s, now = self.store.read(), self.now()
        # viewers first, then the oldest unfinished episode
        ready = [(NODES.index(e["node"]) < NODES.index("live"), int(n)) for n, e in s["episodes"].items()
                 if e["node"] != "done" and (e["status"] == "ready" or (e["status"] == "timer" and e["until"] <= now) or e["status"] == "running")]
        if ready:
            return {"did": self.advance(min(ready)[1]), "sleep": 0}
        ahead = sum(NODES.index(e["node"]) < NODES.index("live") or (e["node"] == "live" and e.get("publish_at", 0) > now)
                    for e in s["episodes"].values())
        if ahead < int(s["config"]["buffer"]):
            return {"did": self.plan(), "sleep": 0}
        times = [e["until"] - now for e in s["episodes"].values() if e["status"] == "timer"]
        return {"did": "", "sleep": max(20, min([300, *times])), "next": max(20, min([DAY, *times]))}

    def plan(self) -> str:
        with self.store.edit() as s:
            n = max([int(x) for x in s["episodes"]] or [0]) + 1
            pb = playbook.load(self.sdir)
            playbook_before = json.dumps(pb)
            learn.widen(pb, self.results(s))
            knobs = learn.knobs_for_next(pb, n)
            if json.dumps(pb) != playbook_before:
                playbook.save(self.sdir, pb)
            x = pb["experiment"]
            test = x["id"] if x and n in x["episodes"] else None
            s["episodes"][str(n)] = {"node": "research", "status": "ready", "tries": 0, "knobs": knobs, "test": test, "note": "", "history": [], "cost_seen": 0}
            self.epdir(n).mkdir(parents=True, exist_ok=True)
            (self.epdir(n) / "flow.json").write_text(json.dumps({"knobs": knobs, "test": test, "playbook": pb["version"]}, indent=1) + "\n")
        msg = f"วางแผน EP.{n}" + (f" · ทดลอง {x['knob']} = {x['value']}" if test else "")
        self.say(msg, ep=n, node="plan")
        return msg

    def advance(self, n: int) -> str:
        """Run the current node of one episode and record what came of it."""
        key = str(n)
        with self.store.edit() as s:
            e = s["episodes"][key]
            month = sum(x["usd"] for x in s["spend"] if x["t"] > self.now() - 30 * DAY)
            if month >= s["config"]["month_usd"] and e["node"] in ("research", "write", "build", "package"):
                s["paused"] = f"ใช้งบ Claude ครบ ${month:.2f} ใน 30 วันแล้ว (เพดาน ${s['config']['month_usd']:.0f})"
                self.say("หยุดพัก: " + s["paused"], level="warn")
                return s["paused"]
            node, view = e["node"], json.loads(json.dumps(e))  # copied first: `needs` tells us what we already asked
            e.update(status="running", needs="", started=self.now())
        total, t0 = self.hands.cost(self.epdir(n)), self.now()
        before = view.get("cost_seen", total)  # counted so far; more than that was spent by a step that was killed
        update, status, until, needs, error = {}, "ready", 0, "", ""
        go = NODES[NODES.index(node) + 1]
        try:
            update = getattr(self, "node_" + node)(n, view) or {}
            if go == "done":
                status = "done"
        except Wait as w:
            go, status, until, needs = node, "timer", self.now() + w.seconds, w.needs
        except Ask as a:
            go, status, needs = node, "human", str(a)
        except GoBack as g:
            go, update = g.node, {"note": g.note, "bounces": view.get("bounces", 0) + 1}
            if update["bounces"] > 2:  # each trip costs money: after two, a person should look
                go, status, needs = node, "stuck", f"แก้วนไปมา 2 รอบแล้ว: {g.note[:200]}"
        except Exception as exc:  # noqa: BLE001 - any failure of a node is a state of the episode, never of the loop
            if QUOTA.search(str(exc)):  # the Claude plan is used up for now: nobody's fault, so it is no failed try
                go, status, until, needs = node, "timer", self.now() + 1800, "โควตาแพ็กเกจ Claude เต็ม ระบบจะลองใหม่เองทุก 30 นาที ไม่ต้องกดอะไร"
            else:
                error, go = f"{type(exc).__name__}: {exc}"[-700:], node
        total = self.hands.cost(self.epdir(n))
        spent = max(0.0, total - before)
        with self.store.edit() as s:
            e = s["episodes"].get(key)
            if e is not None:
                e["cost_seen"] = round(total, 4)
            if e is None or e["node"] != node or e["status"] == "done":  # the owner skipped it meanwhile
                return f"EP.{n} เปลี่ยนไประหว่างทำ"
            if error:
                e["tries"] += 1
                s["fails"] += 1
                stuck = e["tries"] >= TRIES
                status, until = ("stuck", 0) if stuck else ("timer", self.now() + 600 * 2 ** (e["tries"] - 1))
                needs = "ลองครบ 3 ครั้งแล้วยังไม่ผ่าน" if stuck else ""
                if s["fails"] >= 5:
                    s["paused"] = "ล้มติดกัน 5 ครั้ง หยุดก่อนจะเสียเงินเพิ่ม"
            elif go != node:
                e["tries"] = 0
                s["fails"] = 0
            e.update(update)
            e.update(node=go, status=status, until=until, needs=needs, error=error)
            if spent:
                s["spend"].append({"t": round(self.now()), "usd": round(spent, 4), "ep": n, "node": node})
                e["cost"] = round(e.get("cost", 0) + spent, 4)
            if status != "timer" or error or needs != view.get("needs", ""):
                e["history"] = (e["history"] + [{"t": round(self.now()), "node": node, "to": go, "secs": round(self.now() - t0),
                                                 "ok": not error, "usd": round(spent, 4)}])[-60:]
        msg = f"EP.{n} {node}: " + (f"ล้ม {error[-160:]}" if error else needs or (f"กลับไป {go}" if NODES.index(go) < NODES.index(node) else "เสร็จ"))
        if error or status != "timer" or needs != view.get("needs", ""):
            self.say(msg, ep=n, node=node, level="error" if error else "ask" if needs else "info", usd=round(spent, 3))
        return msg

    # ---- nodes. Return a dict to store; raise Wait / Ask / GoBack to steer
    def node_research(self, n, e):
        if (Path(self.epdir(n)) / "out/run.json").exists() and _busy(self.epdir(n)):
            raise Wait(60)
        bible = self.bible()
        planned = [x for x in bible.get("episodes", []) if x["number"] >= n]
        gates = self.channel.get("gates") or {}
        need_facts, real = bool(gates.get("facts")), n >= (gates.get("real_cases_from") or 10**9)
        have = agents.read_json(self.epdir(n) / "facts.json")
        want = 0 if len(planned) >= 3 else 4
        if not want and (not need_facts or have):
            return {}
        facts, problem, topics = self.hands.research(self.epdir(n), self.plan_of(n) or {}, bible.get("episodes", []), want,
                                                     sorted(self.channel.get("disguises") or {}), real)
        if want:
            titles, last = {t["title"] for t in bible.get("episodes", [])}, max([t["number"] for t in bible.get("episodes", [])] or [0])
            fresh = [t for t in topics if t["title"] not in titles and (not self.channel.get("disguises") or t["disguise"] in self.channel["disguises"])]
            if not fresh and not self.plan_of(n):
                raise RuntimeError("research found no usable new topic")
            for i, t in enumerate(fresh[:4], 1):
                bible.setdefault("episodes", []).append({"number": last + i, **{k: t[k][:400] for k in TOPIC["required"]}, **({"case": t["case"]} if real else {}), "by": "autopilot"})
            _write(self.sdir / "bible.json", bible)
            self.say(f"เพิ่มหัวข้อใหม่ {len(fresh[:4])} เรื่องในแผน", ep=n, node="research")
            if need_facts and not facts:  # the topic did not exist a moment ago: search again, now for its facts
                return self.node_research(n, e)
        if need_facts and not have:
            if problem:
                raise Ask(f"นักค้นข้อมูลยืนยันสัญญาณเตือนของตอนนี้ไม่ได้: {problem[:300]}")
            if len(facts) < 2:
                raise RuntimeError(f"only {len(facts)} facts with a source that really came from the search")
            keep = 7 if real else 5
            if real and validate.case_facts_problem(facts[:keep]):
                raise RuntimeError(validate.case_facts_problem(facts[:keep]))
            day = dt.datetime.fromtimestamp(self.now(), ZoneInfo("Asia/Bangkok")).date().isoformat()
            _write(self.epdir(n) / "facts.json", {"checked": day, "note": "Found by the research agent; every url came from its web search.",
                                                  **({"case": {k: ((self.plan_of(n) or {}).get("case") or {}).get(k, "") for k in ("where", "year", "status")}} if real else {}),
                                                  **({"caution": self.hands.notes[:1200]} if getattr(self.hands, "notes", "") else {}),
                                                  "facts": [{"id": f"f{i}", **f} for i, f in enumerate(facts[:keep], 1)]})
        return {}

    def node_write(self, n, e):
        if _busy(self.epdir(n)):
            raise Wait(60)
        d, note = self.epdir(n), e.get("note", "")
        if e.get("script_ok"):  # the owner likes it more than the critic does
            self.hands.direct(d, "")
            return {"note": "", "script_ok": 0}
        review = agents.read_json(d / "review.json")
        if not note and review and not agents.review_passes(review) and (d / "script.json").exists():
            note = json.dumps(review.get("fixes", []), ensure_ascii=False)  # go on improving, do not start over
        (d / "APPROVED").unlink(missing_ok=True)  # an approval belongs to the script that was read
        (d / "cover.json").unlink(missing_ok=True)  # and so do the covers
        try:
            self.hands.write(d, note)
        except RuntimeError as exc:
            m = re.search(r"critic not satisfied: ([^\n]+)", str(exc))
            if m:
                raise Ask(f"เขียนและแก้แล้ว 3 รอบ นักวิจารณ์ยังไม่พอใจ: {m[1][:400]}") from exc
            raise
        return {"note": ""}

    def node_ok_script(self, n, e):
        if self.store.read()["config"]["mode"] == "both" and not (self.epdir(n) / "APPROVED").exists():
            raise Ask("อ่านบทแล้วอนุมัติ")

    def node_build(self, n, e):
        d = self.epdir(n)
        if _busy(d):
            raise Wait(60)
        if e.get("note"):
            self.hands.direct(d, e["note"])
        mp4 = d / "out/draft.mp4"
        inputs = [p.stat().st_mtime for p in (d / "script.json", d / "shots.json", self.sdir / "channel.json") if p.exists()]
        if not (mp4.exists() and (agents.read_json(d / "out/qa.json") or {}).get("passed") and mp4.stat().st_mtime > max(inputs)):
            try:
                self.hands.build(d)
            except RuntimeError as exc:
                m = re.search(r"episode is [\d.]+s \(must be [^)]+\)|title narration ends at [^\n]+", str(exc))
                if m:  # only the writer can fix the length
                    agents.note(d, "writer", "gate", m[0], m[0])
                    raise GoBack("write", m[0] + ". Fix the length by changing lines, keep the story.") from exc
                raise
        left = (agents.read_json(d / "out/look.json") or {}).get("open") or []
        if left:  # one more repair before asking a person to look
            self.say(f"EP.{n} เหลือจุดที่ภาพยังไม่ดี {len(left)} จุด แก้อีกรอบ", ep=n, node="build")
            self.hands.direct(d, "Only repair these faults: " + json.dumps(
                [{k: f.get(k, "") for k in ("line", "kind", "detail", "fix")} for f in left], ensure_ascii=False))
            self.hands.build(d)
        return {"note": ""}

    def node_package(self, n, e):
        d, script = self.epdir(n), agents.read_json(self.epdir(n) / "script.json")
        seen = agents.read_json(d / "package.json") or {}  # title and text the owner approved, for exactly this script
        if seen.get("script_sha1") == hashlib.sha1((d / "script.json").read_bytes()).hexdigest() and covers.load(d):
            return {"package": {k: seen[k] for k in ("title", "caption", "tags")}}
        style = {**playbook.defaults(), **e.get("knobs", {})}["title_style"]
        old = [x.get("package", {}).get("title") for x in self.store.read()["episodes"].values()]
        facts = {"script": [[l["text"], l.get("on_screen", "")] for l in script["lines"]], "plan": self.plan_of(n), "title_ideas": script["title_options"],
                 "last_titles": [t for t in old if t][-6:]}
        got = None
        for _ in range(2):
            got = self.hands.package(d, facts)
            bad = title_problems(got["title"], style)
            if not bad:
                break
            for b in bad:
                agents.note(d, "packager", "gate", b, got["title"])
            facts["fix"] = bad
        if bad:
            raise RuntimeError("title: " + "; ".join(bad))
        try:
            if not covers.load(d):  # covers that exist and still fit the shots may be the owner's choice: keep them
                self.hands.cover(d)
        except Exception as exc:  # the simple cover from the build is still there: never lose a clip over this
            if QUOTA.search(str(exc)):
                raise
            self.say(f"EP.{n} ทำปก 3 แบบไม่สำเร็จ ใช้ปกพื้นฐานไปก่อน: {str(exc)[:160]}", ep=n, node="package")
        pub, show = self.bible().get("publish") or {}, self.channel.get("channel") or self.sdir.name
        urls = list(dict.fromkeys(f["url"] for f in (agents.read_json(d / "facts.json") or {}).get("facts", [])))
        tags = [t.strip("# ") for t in [*pub.get("tags", []), *got["tags"]] if t.strip("# ")]
        footer = pub.get("case_footer") if (agents.read_json(d / "facts.json") or {}).get("case") else ""
        full = f"{got['title'].strip()} | {show}" + ("" if self.channel.get("standalone") else f" EP.{n}")
        text = "\n\n".join(x for x in [got["description"].strip(), footer or pub.get("footer", ""), ("แหล่งข้อมูล\n" + "\n".join(urls)) if urls else "",
                                       " ".join("#" + t.replace(" ", "") for t in tags[:3]) + " #Shorts"] if x)
        return {"package": {"title": full if len(full) <= 100 else got["title"].strip()[:100], "caption": text[:4900], "tags": list(dict.fromkeys(tags))[:15]}}

    def slot(self, s: dict, e: dict) -> float:
        """The first free publishing time for this clip."""
        cfg = s["config"]
        lead = 12 * 3600 if cfg["mode"] == "none" else 3600
        after = max([self.now() + lead, *[x["publish_at"] for x in s["episodes"].values() if x.get("publish_at")]])
        return next_slot(after, cfg["days"], int({**playbook.defaults(), **e.get("knobs", {})}["publish_hour"]), cfg["tz"])

    def calendar(self, count: int = 6) -> list[dict]:
        """What goes out when: clips YouTube already holds, then the plan if every step is ready in time."""
        s, now = self.store.read(), self.now()
        out = [{"n": int(n), "at": e["publish_at"], "sure": True} for n, e in s["episodes"].items()
               if e.get("video_id") and (e.get("publish_at") or 0) > now and not e.get("skipped")]
        todo = [(int(n), e) for n, e in s["episodes"].items() if e["node"] != "done" and not e.get("video_id")]
        new = {"knobs": playbook.load(self.sdir)["knobs"]}
        todo += [(t["number"], new) for t in self.bible().get("episodes", []) if str(t["number"]) not in s["episodes"]]
        for n, e in sorted(todo, key=lambda x: x[0])[:max(0, count - len(out))]:
            at = self.slot(s, e)
            s["episodes"][str(n)] = {**e, "publish_at": at}  # a copy: the next clip takes the slot after it
            out.append({"n": n, "at": at, "sure": False})
        return sorted(out, key=lambda x: x["at"])

    def node_ok_clip(self, n, e):
        if e.get("clip_ok"):
            return {}
        why = self.not_ready_for_public(n)
        if self.store.read()["config"]["mode"] != "none":
            raise Ask("ดูคลิปแล้วอนุมัติให้ตั้งเวลาโพสต์")
        if why:
            raise Ask("ยังปล่อยเองไม่ได้: " + " · ".join(why))

    def node_publish(self, n, e):
        s, d = self.store.read(), self.epdir(n)
        if e.get("video_id"):
            return {}
        if e.get("upload") == "sending":
            raise Ask("การอัปโหลดครั้งก่อนหลุดกลางทาง: ดูใน YouTube Studio ว่ามีคลิปนี้หรือยัง แล้วใส่ video id หรือกดอัปใหม่")
        if any(int(k) < n and NODES.index(x["node"]) <= NODES.index("publish") for k, x in s["episodes"].items()):
            raise Wait(600)  # the story runs in order
        if not self.hands.connected():
            raise Wait(120, "เชื่อมบัญชี YouTube ในแท็บ บัญชีโพสต์")
        cfg, there = s["config"], self.hands.channel()
        if there["id"] != cfg.get("channel_id"):  # a shared login may point at another channel: a clip there is public and embarrassing
            raise Ask(f"บัญชีที่เชื่อมอยู่คือช่อง {there['name']} แต่ยังไม่ได้ยืนยันว่าให้โพสต์รายการนี้ลงช่องนี้: กด “ใช้ช่องนี้” ด้านบน หรือเชื่อมบัญชีของช่องที่ถูกต้อง")
        slot = self.slot(s, e)

        def save(row: dict):  # called during the upload: a crash must never lead to a second copy
            with self.store.edit() as st:
                ep = st["episodes"][str(n)]
                if row.get("remote_id"):
                    ep.update(video_id=row["remote_id"], url=row.get("url"), publish_at=slot, upload="sent")
                elif row.get("sending"):
                    ep["upload"] = "sending"
        self.hands.upload(d, {**e["package"], "privacy": "private", "publish_at": youtube.iso(slot), "synthetic": True,
                              "made_for_kids": False}, save)
        self.say(f"EP.{n} อยู่บน YouTube แล้ว (ส่วนตัว) จะเปิดสาธารณะ {_local(slot, cfg['tz'])}", ep=n, node="publish")
        return {}

    def trial(self, n: int, channel_id: str = "", nap=time.sleep) -> str:
        """Upload one approved clip as private with no publishing time: only the owner can ever make it public."""
        self.adopt()
        s, d, key = self.store.read(), self.epdir(n), str(n)
        e, pack = s["episodes"].get(key), agents.read_json(d / "package.json")
        if e is None or not pack or not (d / "APPROVED").exists():
            raise ValueError("needs an approved episode with a package.json (title, caption, tags)")
        if e.get("video_id") or e.get("upload") == "sending":
            raise ValueError("this clip was sent before: look in YouTube Studio")
        if not (d / "out/draft.mp4").exists() or not (agents.read_json(d / "out/qa.json") or {}).get("passed"):
            raise ValueError("no finished clip that passed QA")
        there = self.hands.channel()
        if there["id"] != (channel_id or s["config"].get("channel_id")):
            raise ValueError(f"the login points at {there['name']} ({there['id']}), which is not the confirmed channel")

        def save(row: dict):
            with self.store.edit() as st:
                ep = st["episodes"][key]
                if row.get("remote_id"):
                    ep.update(video_id=row["remote_id"], url=row.get("url"), upload="sent", trial=True, package=pack, clip_ok=round(self.now()),
                              node="live", status="ready", needs="", error="")
                elif row.get("sending"):
                    ep["upload"] = "sending"
        self.hands.upload(d, {**pack, "privacy": "private", "synthetic": True, "made_for_kids": False}, save)
        self.say(f"EP.{n} อยู่บน YouTube แล้ว แบบส่วนตัว ไม่ได้ตั้งเวลาเผยแพร่", ep=n, node="publish")
        vid, got = self.store.read()["episodes"][key]["video_id"], ""
        for i in range(40):  # YouTube ignores a cover that arrives before it has finished processing the video
            got = self.hands.thumbnail(d, vid)
            if got:
                break
            nap(15)
        with self.store.edit() as st:
            st["episodes"][key]["thumb"] = got
        return f"https://youtube.com/shorts/{vid} · cover: {got or 'still processing'} · {self.hands.video(vid)}"

    def node_live(self, n, e):
        if e.get("trial"):  # the owner publishes it by hand; the loop only notices
            v = self.hands.video(e["video_id"])
            if v is None:
                raise Ask("ไม่พบคลิปบน YouTube (ถูกลบ?) กดข้ามเรื่องนี้ หรือใส่ video id ใหม่")
            if v["privacy"] != "public" and not v.get("publish_at"):
                raise Wait(900, "อยู่บน YouTube แบบส่วนตัว ถ้าพอใจแล้ว ให้เผยแพร่หรือตั้งเวลาใน YouTube Studio")
            at = dt.datetime.fromisoformat(v["publish_at"].replace("Z", "+00:00")).timestamp() if v.get("publish_at") else self.now()
            with self.store.edit() as st:
                st["episodes"][str(n)].update(publish_at=at, trial=False)
            e = {**e, "publish_at": at}
        if not e.get("thumb") and self.now() < e["publish_at"] + DAY:
            got = self.hands.thumbnail(self.epdir(n), e["video_id"])
            if not got:  # YouTube ignores a cover that arrives before it has finished processing the video
                raise Wait(300)
            with self.store.edit() as st:
                st["episodes"][str(n)]["thumb"] = got
            self.say(f"EP.{n} " + ("ใส่ปกบน YouTube แล้ว" if got == "set" else f"YouTube ไม่รับปก ({got}) ใส่เองได้ใน YouTube Studio"), ep=n, node="live")
        if self.now() < e["publish_at"] + 900:
            raise Wait(e["publish_at"] + 900 - self.now())
        v = self.hands.video(e["video_id"])
        if v is None:
            raise Ask("ไม่พบคลิปบน YouTube (ถูกลบ?) กดข้ามตอนนี้ หรือใส่ video id ใหม่")
        if v["why"]:
            raise Ask(f"YouTube ไม่รับคลิป: {v['why']}")
        if v["privacy"] != "public":
            raise Wait(3600, "ถึงเวลาแล้วแต่คลิปยังไม่เป็นสาธารณะ ดูใน YouTube Studio")
        return {}

    def node_measure(self, n, e):
        ready = e["publish_at"] + (youtube.WINDOW_DAYS + youtube.LAG_DAYS) * DAY
        if self.now() < ready:
            raise Wait(ready - self.now())
        got = self.hands.stats(e["video_id"], e["publish_at"])
        if got is None:
            if self.now() > ready + 10 * DAY:
                raise Ask("YouTube ยังไม่ให้สถิติของคลิปนี้เลย กดข้ามได้")
            raise Wait(DAY)
        tl = agents.read_json(self.epdir(n) / "out/timeline.json") or e.get("timeline")
        if not tl:
            raise Ask("ไม่มี timeline.json ของตอนนี้ จึงเทียบกราฟกับบทไม่ได้ กดข้ามได้")
        res = learn.result_of(got[0], got[1], tl)
        self.say(f"EP.{n} วัดผลแล้ว: {res['views']:,} วิว" + (f" · ดูต่อที่ 3 วิ {res['hold3']:.0%} · ดูจนจบ {res['finish']:.0%}" if res["hold3"] is not None else ""),
                 ep=n, node="measure")
        return {"result": res}

    # ---- memory and learning
    def harvest(self) -> None:
        """Move new lines of every epN/out/mistakes.jsonl into the channel's memory."""
        seen = self.store.read()["harvest"]
        files = {n.parent.parent.name[2:]: n.stat().st_size for n in self.sdir.glob("ep*/out/mistakes.jsonl")}
        if files == self._sizes and all(n in seen for n in files):
            return
        self._sizes = files
        with self.store.edit() as s:
            mem_path, pb = self.store.dir / "mistakes.json", playbook.load(self.sdir)
            mem, changed = agents.read_json(mem_path) or [], False
            for n in sorted(s["episodes"], key=int):
                p = self.epdir(n) / "out/mistakes.jsonl"
                if not p.exists():
                    continue
                rows = [json.loads(x) for x in p.read_text(encoding="utf-8").splitlines() if x.strip()]
                new, s["harvest"][n] = rows[s["harvest"].get(n, 0):], len(rows)
                if new:
                    changed = True
                    for k in learn.remember(mem, int(n), new, pb):
                        self.say(f"พลาดซ้ำเรื่องเดิม: {k} (EP.{n})", ep=int(n), level="warn")
            if changed:
                _write(mem_path, mem)
                playbook.save(self.sdir, pb)

    def learn(self, s: dict) -> str:
        """Close a finished test, turn repeated mistakes into rules, start the next test."""
        pb, now = playbook.load(self.sdir), self.now()
        results, knobs_of = self.results(s), {int(n): e.get("knobs", {}) for n, e in s["episodes"].items()}
        if pb["experiment"]:  # a skipped episode will never be measured
            pb["experiment"]["episodes"] = [n for n in pb["experiment"]["episodes"] if not s["episodes"].get(str(n), {}).get("skipped")]
        x = learn.judge(pb, results, now)
        if x:
            playbook.save(self.sdir, pb)
            word = {"adopted": "ได้ผล ใช้ต่อ", "rejected": "ไม่ได้ผล กลับไปแบบเดิมและจะไม่ลองซ้ำ", "inconclusive": "ข้อมูลไม่พอ กลับไปแบบเดิม"}[x["verdict"]]
            self.say(f"จบการทดลอง {x['knob']} = {x['value']}: {word}", level="learn")
        failed_starts = sum(t["metric"] == "hold3" and t["verdict"] == "rejected" for t in pb["tested"])
        if len(results) >= 10 and failed_starts >= 2 and learn.diagnose([results[n] for n in sorted(results)[-6:]]) == "hook" and not s.get("pivot"):
            with self.store.edit() as st:  # settings cannot fix a topic nobody wants: that is the owner's call
                st["pivot"], st["paused"] = round(now), "10 คลิปแล้วคนยังปัดทิ้งตอนต้น แม้ลองเปลี่ยนการเปิดเรื่อง 2 แบบ: ถึงเวลาคิดเรื่องเปลี่ยนแนว (กดเดินต่อได้ถ้ายังอยากไปต่อ)"
                self.say("หยุดพัก: " + st["paused"], level="warn")
            return "ขอให้เจ้าของตัดสินใจเรื่องแนวช่อง"
        fair = learn.comparable(pb, results, knobs_of)
        due = [m for m in learn.lessons_due(agents.read_json(self.store.dir / "mistakes.json") or [], pb)
               if s["asked"].get(m["key"], 0) < now - DAY]
        weak = learn.diagnose(list(fair.values()))
        cand = [] if pb["experiment"] or len(fair) < learn.BASELINE or s["learned_from"] == len(results) else learn.candidates(pb, weak)
        if not due and not cand:
            if x:
                return "ตัดสินการทดลอง"
            return ""
        payload = {"mistakes_due": [{k: m[k] for k in ("key", "agent", "examples", "old_rule")} for m in due[:5]], "weakest_place": weak,
                   "results": {f"EP.{n}": {k: v for k, v in r.items() if k != "curve"} for n, r in list(results.items())[-10:]},
                   "candidates": cand, "tests_so_far": [{k: t.get(k) for k in ("knob", "value", "verdict", "metric", "base", "got")} for t in pb["tested"]]}
        before, answer = self.hands.cost(self.store.dir), {}
        try:
            answer = self.hands.analyse(payload)
        except (agents.AgentError, OSError) as exc:
            self.say(f"นักวิเคราะห์ตอบไม่ได้: {exc}"[:300], level="error")
        latest = max(results or [int(n) for n in s["episodes"]] or [0])
        made = []
        for l in answer.get("rules", []):
            m = next((m for m in due if m["key"] == l["key"]), None)  # only for mistakes that were really due
            if m and playbook.add_rule(pb, m["agent"], l["rule"], "mistake", [f"EP.{v['ep']} {v['line']} {v['detail']}" for v in m["examples"]],
                                       max(map(int, m["episodes"])), m["key"], now):
                made.append(l["rule"])
        started = None
        if cand:
            pick = next((c for c in cand if (c["knob"], c["value"]) == (answer.get("knob"), answer.get("value"))), None)
            why = answer.get("why", "") if pick else f"ค่าที่ยังไม่เคยลองตัวแรกสำหรับจุดอ่อน '{weak}'"
            pick = pick or cand[0]
            started = learn.start_experiment(pb, fair, pick["knob"], pick["value"], why, now)
        playbook.save(self.sdir, pb)
        spent = max(0.0, self.hands.cost(self.store.dir) - before)
        with self.store.edit() as st:
            st["learned_from"] = len(results) if cand else st["learned_from"]
            st["asked"].update({m["key"]: now for m in due[:5]})
            if spent:
                st["spend"].append({"t": round(now), "usd": round(spent, 4), "ep": latest, "node": "learn"})
            if answer.get("diagnosis"):
                st["analysis"] = {"t": round(now), "text": answer["diagnosis"], "weak": weak, "videos": len(results)}
        for r in made:
            self.say(f"กฎใหม่: {r}", level="learn")
        if started:
            self.say(f"เริ่มทดลอง: {started['knob']} = {started['value']} กับ {learn.TEST} คลิปถัดไป", level="learn")
        return "เรียนรู้จากผลและข้อผิดพลาด"


# ---------------------------------------------------------------- owner's buttons

def command(series_dir: Path, act: str, ep: int | None = None, now: float | None = None, **a) -> str:
    """Everything the owner can press. Works while the loop is running."""
    store, now = Store(series_dir), now or time.time()
    with store.edit() as s:
        e = s["episodes"].get(str(ep)) if ep is not None else None
        if act in ("approve", "reject", "retry", "skip", "video", "cover", "cover_again") and e is None:
            raise ValueError(f"EP.{ep} is not in the loop")
        if act == "approve":
            if e["status"] != "human" or e["node"] not in ("write", "ok_script", "ok_clip"):
                raise ValueError(f"EP.{ep} is not waiting for an approval")
            if e["node"] == "write":
                e["script_ok"] = round(now)
            elif e["node"] == "ok_script":
                (Path(series_dir) / f"ep{ep}" / "APPROVED").write_text("owner\n")
            else:
                e["clip_ok"] = round(now)
            e.update(status="ready", needs="")
            msg = f"คุณอนุมัติ EP.{ep} ({'คลิป' if e['node'] == 'ok_clip' else 'บท'})"
        elif act == "reject":
            note, target = str(a.get("note", "")).strip(), a.get("target", "script")
            if e["node"] not in ("ok_script", "ok_clip") or e["status"] != "human":
                raise ValueError(f"EP.{ep} is not waiting for an approval")
            if not note or target not in ("script", "shots"):
                raise ValueError("say what must change, and whether it is the script or the shots")
            e.update(node="write" if target == "script" else "build", status="ready", needs="", note=note[:600], clip_ok=0)
            if a.get("remember"):
                pb = playbook.load(series_dir)
                if not playbook.add_rule(pb, "writer" if target == "script" else "director", note[:240], "owner", [f"EP.{ep}"], int(ep), now=now):
                    raise ValueError("a rule needs 8–240 characters")
                playbook.save(series_dir, pb)
            msg = f"คุณให้แก้ EP.{ep}: {note[:160]}"
        elif act == "retry":
            if e["status"] not in ("stuck", "timer", "human"):
                raise ValueError("nothing to retry")
            if e["node"] in ("ok_script", "ok_clip"):
                raise ValueError("this one needs approve or reject")
            e.update(status="ready", tries=0, bounces=0, error="", needs="", **({"upload": ""} if e["node"] == "publish" else {}))
            msg = f"ลอง EP.{ep} ใหม่"
        elif act == "skip":
            e.update(node="done", status="done", needs="", skipped=True)
            msg = f"ข้าม EP.{ep}" + (" คลิปยังอยู่บน YouTube ถ้าไม่อยากให้เผยแพร่ ต้องลบหรือยกเลิกเวลาใน YouTube Studio" if e.get("video_id") else "")
        elif act == "video":
            vid = str(a.get("video_id", ""))
            if not re.fullmatch(r"[A-Za-z0-9_-]{11}", vid):
                raise ValueError("a YouTube video id has 11 characters")
            e.update(thumb="yours", video_id=vid, url=f"https://youtube.com/shorts/{vid}", upload="sent", publish_at=e.get("publish_at") or now, node="live", status="ready", needs="")
            msg = f"ผูก EP.{ep} กับคลิป {vid}"
        elif act == "cover":
            if e.get("thumb"):
                raise ValueError("the cover is already on YouTube: change it in YouTube Studio")
            covers.pick(Path(series_dir) / f"ep{ep}", int(a.get("pick", 0)))
            msg = f"คุณเลือกปกแบบที่ {int(a['pick'])} ของ EP.{ep}"
        elif act == "cover_again":  # YouTube refused it before; the owner says that the reason is gone
            if e["node"] != "live" or e["status"] == "running" or e.get("thumb") in (None, "", "set", "yours"):
                raise ValueError("no refused cover to send again")
            e.update(thumb="", status="ready")
            msg = f"คุณให้ลองใส่ปก EP.{ep} อีกครั้ง"
        elif act == "mode":
            if a.get("mode") not in MODES:
                raise ValueError(f"mode must be one of {', '.join(MODES)}")
            s["config"]["mode"] = a["mode"]
            for x in s["episodes"].values():
                if x["status"] == "human" and x["node"] in ("ok_script", "ok_clip"):
                    x["status"] = "ready"  # ask again under the new rule
            msg = f"เปลี่ยนโหมดเป็น {a['mode']}"
        elif act in ("pause", "resume"):
            s["paused"] = "คุณกดพัก" if act == "pause" else ""
            s["fails"] = 0
            msg = "พักลูป" if act == "pause" else "เดินลูปต่อ"
        elif act == "channel":
            if not a.get("channel_id"):
                raise ValueError("connect YouTube first")
            s["config"].update(channel_id=str(a["channel_id"]), channel_name=str(a.get("channel_name", ""))[:100])
            for x in s["episodes"].values():
                if x["node"] == "publish" and x["status"] == "human" and x.get("upload") != "sending":
                    x.update(status="ready", needs="")
            msg = f"โพสต์รายการนี้ลงช่อง {a.get('channel_name') or a['channel_id']}"
        elif act == "schedule":
            days, hour = [x for x in WEEK if x in (a.get("days") or [])], str(a.get("hour", ""))
            if not days or hour not in playbook.KNOBS["publish_hour"]["options"]:
                raise ValueError("choose at least one day and one of the offered hours")
            pb = playbook.load(series_dir)
            testing = (pb["experiment"] or {}).get("knob") == "publish_hour"
            if hour != pb["knobs"]["publish_hour"]:
                if testing:
                    raise ValueError("กำลังทดสอบเวลาโพสต์อยู่ เปลี่ยนเวลาได้หลังการทดสอบจบ")
                pb["knobs"]["publish_hour"] = hour
                playbook.change(pb, f"publish_hour={hour}", "owner", now)
                playbook.save(series_dir, pb)
            s["config"]["days"] = days
            for x in s["episodes"].values():  # what YouTube already holds keeps its time
                if not x.get("video_id") and x["node"] != "done" and not testing:
                    x["knobs"] = {**x.get("knobs", {}), "publish_hour": hour}
            msg = f"ตารางโพสต์: {' '.join(DAY_TH[x] for x in days)} เวลา {hour}:00"
        elif act == "budget":
            usd = float(a.get("usd", 0))
            if not 1 <= usd <= 1000:
                raise ValueError("monthly budget must be 1–1000 USD")
            s["config"]["month_usd"] = usd
            msg = f"ตั้งงบเดือนละ ${usd:.0f}"
        elif act == "drop_rule":
            pb = playbook.load(series_dir)
            r = next((r for r in pb["rules"] if r["id"] == a.get("rule") and r["status"] == "active"), None)
            if not r:
                raise ValueError("no such rule")
            r["status"] = "removed by owner"
            playbook.change(pb, f"removed rule {r['id']}", "owner", now)
            playbook.save(series_dir, pb)
            msg = f"ลบกฎ {r['id']}"
        else:
            raise ValueError(f"unknown command {act}")
    store.event(msg, now, ep=ep, level="owner")
    return msg


def title_problems(title: str, style: str) -> list[str]:
    p = []
    if not 5 <= len(title.strip()) <= 60:
        p.append("title must be 5–60 characters")
    if re.search(r"[<>#]|https?:", title):
        p.append("title must not contain hashtags, links or angle brackets")
    if style == "number" and not re.search(r"\d", title):
        p.append("title must contain a number written in digits")
    if style == "question" and not re.search(r"\?|ไหม|อะไร|ทำไม|ใคร|ยังไง|หรือ|เท่าไร|ที่ไหน", title):
        p.append("title must be a question")
    return p


def _busy(epdir: Path) -> bool:
    """Someone (you, in the Studio) is already running make.py on this episode."""
    run = agents.read_json(epdir / "out/run.json") or {}
    if not run.get("pid") or "ended" in run or run["pid"] == os.getpid():
        return False
    try:
        os.kill(int(run["pid"]), 0)
        return True
    except OSError:
        return False


def _write(p: Path, data) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    tmp.replace(p)


def _local(t: float, tz: str) -> str:
    return dt.datetime.fromtimestamp(t, ZoneInfo(tz)).strftime("%d/%m %H:%M")


@contextmanager
def runner_lock(series_dir: Path):
    """One loop per channel."""
    d = Path(series_dir) / "loop"
    d.mkdir(parents=True, exist_ok=True)
    with (d / ".runner").open("a+") as f:
        for i in range(6):
            try:
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError:
                if i == 5:
                    raise SystemExit("this channel's autopilot is already running")
                time.sleep(0.2)  # is_running() holds the lock for a moment while it looks
        f.seek(0); f.truncate(); f.write(str(os.getpid())); f.flush()
        try:
            yield
        finally:
            f.seek(0); f.truncate(); f.flush()


def is_running(series_dir: Path) -> bool:
    """Asks the lock, not a process id: that also works when the loop runs in another container."""
    try:
        with (Path(series_dir) / "loop/.runner").open("r") as f:
            fcntl.flock(f, fcntl.LOCK_SH | fcntl.LOCK_NB)
            return False
    except FileNotFoundError:
        return False
    except OSError:
        return True


def status_text(series_dir: Path) -> str:
    s, pb = Store(series_dir).read(), playbook.load(series_dir)
    out = [f"mode {s['config']['mode']} · playbook v{pb['version']} · " + (f"paused: {s['paused']}" if s["paused"] else "active")]
    for n in sorted(s["episodes"], key=int):
        e = s["episodes"][n]
        r = e.get("result")
        out.append(f"  EP.{n:<3}{e['node']:<10}{e['status']:<8}${e.get('cost', 0):.2f}  {e.get('needs') or e.get('error', '')[:120]}"
                   + (f"  {r['views']} views, hold3 {r['hold3']}, finish {r['finish']}" if r else ""))
    x = pb["experiment"]
    if x:
        out.append(f"  test {x['id']}: {x['knob']}={x['value']} on EP {x['episodes']} ({x['metric']} base {x['base']})")
    out += [f"  rule {r['id']} [{r['agent']}] {r['text']}" for r in playbook.active_rules(pb)]
    return "\n".join(out)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["run", "tick", "status", "approve", "reject", "retry", "skip", "video", "mode", "pause", "resume", "budget", "drop_rule", "trial", "schedule"])
    ap.add_argument("series")
    ap.add_argument("arg", nargs="?", help="episode number, or the mode / budget / rule id, or the days (thu,fri,sat)")
    ap.add_argument("--hour", default="", help="schedule: 12, 17, 19 or 21")
    ap.add_argument("--note", default=""); ap.add_argument("--target", default="script", choices=["script", "shots"])
    ap.add_argument("--remember", action="store_true", help="also make the note a rule for every future episode")
    ap.add_argument("--video-id", default="")
    ap.add_argument("--channel-id", default="", help="trial: the channel it may go to, if none is confirmed on the page yet")
    a = ap.parse_args()
    sdir = HERE / "series" / a.series
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,40}", a.series) or not (sdir / "channel.json").exists():
        ap.error(f"no channel {a.series} in blocky/series/")
    if a.cmd == "status":
        print(status_text(sdir))
    elif a.cmd in ("run", "tick"):
        with runner_lock(sdir):
            while True:
                r = Autopilot(sdir).tick()
                if r["did"]:
                    print(time.strftime("%H:%M:%S"), r["did"], flush=True)
                    continue
                if a.cmd == "tick":
                    break
                time.sleep(min(60, r["sleep"]))  # short naps: your buttons should feel immediate
    elif a.cmd == "trial":
        with runner_lock(sdir):
            try:
                print(Autopilot(sdir).trial(int(a.arg), a.channel_id))
            except (ValueError, PublishError) as exc:
                print("✗", exc)
                sys.exit(2)
    else:
        try:
            extra = {"mode": a.arg, "usd": a.arg, "rule": a.arg, "note": a.note, "target": a.target, "remember": a.remember, "video_id": a.video_id, "days": str(a.arg or "").split(","), "hour": a.hour}
            ep = int(a.arg) if a.cmd in ("approve", "reject", "retry", "skip", "video") and str(a.arg or "").isdigit() else None
            print(command(sdir, a.cmd, ep, **extra))
        except ValueError as exc:
            print("✗", exc)
            sys.exit(2)


if __name__ == "__main__":
    main()
