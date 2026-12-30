"""A pretend channel for the autopilot: no Claude, no rendering, no YouTube, and a clock that jumps.

Viewers follow a hidden truth (`TRUTH`). The loop does not know it and must find it out from the numbers.
Used by tests/test_autopilot.py; `python3 tests/flow_sim.py <empty dir>` builds a demo channel for the web page.
"""
from __future__ import annotations

import json
import random
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "blocky"))

import autopilot  # noqa: E402
from pipeline import agents  # noqa: E402

DAY = 86400
START = 1798700000.0  # 31 Dec 2026
# change in "still watching at 3 s" / "watched to the end" per setting; everything not listed makes no difference
TRUTH = {("opening", "action"): (0.22, 0.05), ("hook_type", "lie"): (-0.10, -0.03), ("length", "45"): (0.0, 0.12)}


class SimHands:
    def __init__(self, sdir: Path, clock, seed=7, views=2400, truth=None):
        self.sdir, self.clock, self.rng = Path(sdir), clock, random.Random(seed)
        self.views, self.truth, self.uploads, self.calls = views, TRUTH if truth is None else truth, {}, []
        self.fail, self.link, self.habit = {}, True, True

    def _knobs(self, d):
        return json.loads((d / "flow.json").read_text())["knobs"] if (d / "flow.json").exists() else {}

    def _spend(self, d, usd):
        p = d / "out/agent_costs.jsonl"
        p.parent.mkdir(parents=True, exist_ok=True)
        with p.open("a") as f:
            f.write(json.dumps({"cost_usd": usd}) + "\n")

    def _maybe_fail(self, what):
        self.calls.append(what)
        if self.fail.get(what, 0) > 0:
            self.fail[what] -= 1
            raise RuntimeError(f"simulated {what} failure")

    def research(self, d, plan, known, want, disguises, real_cases=False):
        self._maybe_fail("research")
        self._spend(d, 0.12)
        topics = [{"title": f"เรื่องใหม่ {len(known) + i}", "summary": "s", "warning": "w", "disguise": disguises[0] if disguises else "", "cliff": "c"}
                  for i in range(1, want + 1)]
        return [{"claim": f"ข้อเท็จจริง {i}", "url": f"https://news.example/{d.name}/{i}"} for i in range(3)], "", topics

    def write(self, d, note):
        self._maybe_fail("write")
        self._spend(d, 1.0)
        n = int(d.name[2:])
        (d / "script.json").write_text(json.dumps({"title": f"ช่องจำลอง EP.{n} : ตอนที่ {n}", "title_options": ["a", "b", "c"], "note": note, "lines": [
            {"id": f"l{i:02}", "beat": b, "text": f"บรรทัดที่ {i}", "on_screen": ""} for i, b in enumerate(
                ["hook"] * 3 + ["setup"] * 3 + ["escalate"] * 6 + ["twist"] * 4 + ["cliff"] * 4, 1)]}))
        (d / "shots.json").write_text("{}")
        (d / "review.json").write_text(json.dumps({"verdict": "pass", "scores": {k: 9 for k in agents.SCORES}}))

    def direct(self, d, note):
        self.calls.append("direct:" + note)

    def build(self, d):
        self._maybe_fail("build")
        self._spend(d, 0.6)
        lines = json.loads((d / "script.json").read_text())["lines"]
        dur = 44.0 if self._knobs(d).get("length") == "45" else 64.0
        step = (dur - 2.6) / len(lines)
        (d / "out/timeline.json").write_text(json.dumps({"duration": dur, "end_card": dur - 2.6, "lines": [
            {**l, "start": i * step, "end": (i + 1) * step - 0.1} for i, l in enumerate(lines)]}))
        (d / "out/qa.json").write_text('{"passed": true}')
        (d / "out/look.json").write_text('{"open": []}')
        (d / "out/draft.mp4").write_bytes(b"simulated")
        # the director keeps hiding faces until a rule tells it not to
        rules = agents.read_json(self.sdir / "loop/playbook.json") or {"rules": []}
        if self.habit and not any(r["agent"] == "director" and r["status"] == "active" for r in rules["rules"]):
            agents.note(d, "director", "look", "face_covered", "the parcel hides the mouth of the speaker", "l11")

    def package(self, d, facts):
        return {"title": f"ทำไมกล่อง {d.name[2:]} ใบนี้ไม่มีคนสั่ง?", "description": "เรื่องย่อ", "tags": ["เตือนภัย"]}

    def analyse(self, p):
        self._spend(self.sdir / "loop", 0.05)
        c = p["candidates"]
        return {"rules": [{"key": m["key"], "rule": "Hold parcels below y 1.0 so the mouth of a speaker is never covered."} for m in p["mistakes_due"]],
                "knob": c[0]["knob"] if c else "", "value": c[0]["value"] if c else "", "why": "simulated analyst",
                "diagnosis": f"ข้อมูลจำลอง: จุดที่อ่อนที่สุดคือ {p['weakest_place']}"}

    def cost(self, d):
        p = Path(d) / "out/agent_costs.jsonl"
        return sum(json.loads(l)["cost_usd"] for l in p.read_text().splitlines()) if p.exists() else 0.0

    def connected(self):
        return self.link

    def channel(self):
        return {"id": "UCsim", "name": "sim"}

    def upload(self, d, options, save):
        self._maybe_fail("upload")
        vid = f"sim{int(d.name[2:]):08d}"
        self.uploads[vid] = options
        save({"sending": True})
        save({"remote_id": vid, "url": f"https://youtube.com/shorts/{vid}"})

    def cover(self, d, note=""):
        self._maybe_fail("cover")
        self._spend(d, 0.1)

    def thumbnail(self, d, vid):
        self.calls.append("thumbnail")
        return "" if self.calls.count("thumbnail") < 2 else "set"  # still processing at first

    def video(self, vid):
        return {"privacy": "public", "why": None}

    def stats(self, vid, published):
        d = self.sdir / f"ep{int(vid[3:])}"
        hold, finish = 0.58, 0.27
        for k, v in self._knobs(d).items():
            a, b = self.truth.get((k, v), (0, 0))
            hold, finish = hold + a, finish + b
        hold, finish = hold + self.rng.gauss(0, 0.02), finish + self.rng.gauss(0, 0.015)
        dur = json.loads((d / "out/timeline.json").read_text())["duration"]
        curve = []
        for i in range(1, 101):
            x = i / 100
            t = x * dur
            curve.append([x, 1 - (1 - hold) * min(1, t / 3) if t <= 3 else hold - (hold - finish) * ((t - 3) / (dur - 5.6)) ** 0.8 if t < dur - 2.6 else finish * 0.6])
        views = max(20, int(self.views * self.rng.lognormvariate(0, 0.35)))
        return {"views": views, "likes": views // 25, "comments": views // 300, "shares": views // 90, "subscribersGained": views // 200,
                "averageViewDuration": dur * (hold + finish) / 2, "averageViewPercentage": 50 * (hold + finish), "engagedViews": int(views * hold)}, curve


def channel(sdir: Path, **gates) -> None:
    sdir.mkdir(parents=True, exist_ok=True)
    (sdir / "channel.json").write_text(json.dumps({"channel": "ช่องจำลอง", "voice": {"engine": "gcloud"}, "visual_qa": True, "disguises": {"courier": {}},
                                                   "gates": {"facts": True, **gates}, "cast": {}}, ensure_ascii=False))
    (sdir / "bible.json").write_text(json.dumps({"title": "ช่องจำลอง (ข้อมูลสมมติ)", "logline": "ตัวเลขทั้งหมดเป็นข้อมูลจำลอง", "episodes": [
        {"number": i, "title": f"ตอนที่ {i}", "summary": "", "warning": f"w{i}", "disguise": "courier", "cliff": ""} for i in range(1, 6)]}, ensure_ascii=False))


def make(sdir: Path, **kw):
    """→ (pilot, clock, hands). clock[0] is the current pretend time."""
    channel(sdir)
    clock = [START]
    hands = SimHands(sdir, clock, **kw)
    autopilot.command(sdir, "channel", now=START, channel_id="UCsim", channel_name="sim")
    return autopilot.Autopilot(sdir, now=lambda: clock[0], hands=hands), clock, hands


def run(pilot, clock, days: float, on_ask=None) -> None:
    end = clock[0] + days * DAY
    while clock[0] < end:
        if on_ask:
            for n, e in pilot.store.read()["episodes"].items():
                if e["status"] == "human":
                    on_ask(int(n), e)
        r = pilot.tick()
        clock[0] += 60 if r["did"] else max(600, r.get("next", 3600))


if __name__ == "__main__":
    out = Path(sys.argv[1])
    if out.exists() and any(out.iterdir()):
        sys.exit("give an empty directory")
    p, c, h = make(out / "demo-channel")
    c[0] = time.time() - 104 * DAY  # so the demo ends today
    autopilot.command(p.sdir, "mode", mode="none", now=c[0])
    run(p, c, 100)
    autopilot.command(p.sdir, "mode", mode="clip", now=c[0])
    run(p, c, 4)
    print(autopilot.status_text(p.sdir))
