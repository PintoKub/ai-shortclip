"""The loop's judgement, as plain arithmetic. An LLM may suggest a change; only this file decides if it worked.

Two memories:
  mistakes   things that went wrong while making episodes (gate, critic, Visual QA, owner)
  results    what viewers did, per video, over the same first days after publishing
"""
from __future__ import annotations

import re
from statistics import median

from . import playbook

BASELINE = 3        # measured videos before any conclusion about viewers
TEST = 3            # videos per experiment
MAX_TEST = 6        # give up ("inconclusive") if this many videos still give too little data
MIN_VIEWS = 100     # below this, percentages are noise
RULE_AFTER = 2      # the same mistake in this many different episodes becomes a rule
TARGET = {"hold3": 0.70, "finish": 0.35}  # goals from PLAN.md, not YouTube benchmarks
METRIC_TH = {"hold3": "ยังดูอยู่ที่ 3 วิ", "finish": "ดูถึงตอนจบ", "avg_percent": "ดูเฉลี่ยกี่ %", "avg_seconds": "ดูเฉลี่ยกี่วิ", "views": "ยอดดู"}


# ---------------------------------------------------------------- mistakes

def mistake_kind(source: str, text: str) -> str:
    """Same fault, same key: drop line ids, numbers and quoted values from a gate message."""
    if source != "gate":
        return re.sub(r"[^a-z0-9_]+", "_", str(text).lower()).strip("_")[:40] or "other"
    text = re.sub(r"\([^)]*\)", " ", re.sub(r"^\s*(shot|script|shots)?\s*(l\d+)?\s*:?\s*", "", str(text)))
    text = re.sub(r"[`'\"\[\]]|\bl\d+\b|\bch\d\b|[-\d.]+", " ", text)
    return "_".join(re.findall(r"[a-z_]+", text.lower())[:7]) or "other"


def remember(mem: list[dict], episode: int, rows: list[dict], pb: dict) -> list[str]:
    """Add new mistakes to memory. → keys that broke a rule we already had."""
    repeated = []
    for row in rows:
        key = f"{row['agent']}:{mistake_kind(row['source'], row['kind'])}"
        m = next((x for x in mem if x["key"] == key), None)
        if not m:
            m = {"key": key, "agent": row["agent"], "source": row["source"], "episodes": {}, "examples": []}
            mem.append(m)
        ep = str(episode)
        m["episodes"][ep] = m["episodes"].get(ep, 0) + 1
        m["examples"] = (m["examples"] + [{"ep": episode, "line": row.get("line", ""), "detail": str(row.get("detail", ""))[:220]}])[-6:]
        rule = next((r for r in playbook.active_rules(pb) if r.get("key") == key), None)
        if rule and episode > rule["since_ep"] and rule["last_broken"] != episode:
            rule["repeats"] += 1
            rule["last_broken"] = episode
            repeated.append(key)
    return repeated


def lessons_due(mem: list[dict], pb: dict) -> list[dict]:
    """Mistakes that need a rule: seen in several episodes and no rule yet, or the rule keeps being broken."""
    due = []
    for m in mem:
        rule = next((r for r in playbook.active_rules(pb) if r.get("key") == m["key"]), None)
        if (not rule and len(m["episodes"]) >= RULE_AFTER) or (rule and rule["repeats"] >= 2):
            due.append({**m, "old_rule": rule["text"] if rule else None})
    return due


# ---------------------------------------------------------------- viewers

def at(curve: list[list[float]], x: float) -> float:
    """Value of the retention curve [[position 0–1, watch ratio], …] at position x."""
    prev = curve[0]
    for p in curve:
        if p[0] >= x:
            span = p[0] - prev[0]
            return p[1] if span <= 0 else prev[1] + (p[1] - prev[1]) * (x - prev[0]) / span
        prev = p
    return curve[-1][1]


def result_of(stats: dict, curve: list | None, tl: dict) -> dict:
    """Numbers one video is judged by. Retention is relative to the start, because loops push it above 100%."""
    dur = tl["duration"]
    views = int(stats.get("views") or 0)
    out = {"views": views, "likes": int(stats.get("likes") or 0), "comments": int(stats.get("comments") or 0),
           "shares": int(stats.get("shares") or 0), "subs": int(stats.get("subscribersGained") or 0),
           "engaged": stats.get("engagedViews"), "avg_seconds": stats.get("averageViewDuration"),
           "avg_percent": stats.get("averageViewPercentage"), "thin": views < MIN_VIEWS, "duration": round(dur, 1),
           "hold3": None, "finish": None, "drops": []}
    if curve and curve[0][1] > 0:
        start = curve[0][1]
        out["hold3"] = round(at(curve, 3.0 / dur) / start, 4)
        out["finish"] = round(at(curve, min(0.99, tl["end_card"] / dur)) / start, 4)
        for l in tl["lines"]:
            a, b = at(curve, l["start"] / dur), at(curve, min(1.0, l["end"] / dur))
            out["drops"].append({"line": l["id"], "beat": l["beat"], "text": l["text"], "lost": round((a - b) / start, 4)})
        out["drops"] = [d for d in sorted(out["drops"], key=lambda d: -d["lost"]) if d["lost"] > 0.015][:4]
        out["curve"] = [[round(x, 3), round(y / start, 4)] for x, y in curve]
    return out


def usable(res: dict | None, metric: str) -> bool:
    return bool(res) and res.get(metric) is not None and (metric == "views" or not res["thin"])


def diagnose(results: list[dict]) -> str:
    """Where the channel loses people: hook | ending | reach | good | unknown."""
    good = [r for r in results if usable(r, "hold3")]
    if len(good) < BASELINE:
        return "reach" if len(results) >= BASELINE else "unknown"
    if median(r["hold3"] for r in good) < TARGET["hold3"]:
        return "hook"
    if median(r["finish"] for r in good) < TARGET["finish"]:
        return "ending"
    return "reach" if median(r["views"] for r in results) < 1000 else "good"


def candidates(pb: dict, weak: str) -> list[dict]:
    """Settings worth testing now. Anything already tried and rejected never comes back."""
    tried = {(t["knob"], t["value"]) for t in pb["tested"]}
    order = {"hook": ("hook",), "ending": ("ending", "middle"), "reach": ("reach", "hook"), "good": ("middle", "ending", "reach")}.get(weak, ())
    out = []
    for area in order:
        for knob, spec in playbook.KNOBS.items():
            if spec["fixes"] == area:
                out += [{"knob": knob, "value": v, "means": text} for v, text in spec["options"].items()
                        if v not in (pb["knobs"][knob], "free") and (knob, v) not in tried]
    return out


def comparable(pb: dict, results: dict[int, dict], knobs_of: dict[int, dict]) -> dict[int, dict]:
    """Results of videos made with exactly today's settings; mixing others in would blame the wrong thing."""
    return {e: r for e, r in results.items() if {**playbook.defaults(), **knobs_of.get(e, {})} == pb["knobs"]}


def start_experiment(pb: dict, results: dict[int, dict], knob: str, value: str, why: str, now=None) -> dict | None:
    """results: episode → comparable result. Only a listed candidate with a real baseline can start."""
    spec = playbook.KNOBS.get(knob)
    if pb["experiment"] or not spec or value not in spec["options"] or value == pb["knobs"][knob] \
            or any((t["knob"], t["value"]) == (knob, value) for t in pb["tested"]):
        return None
    base = [ep for ep in sorted(results) if usable(results[ep], spec["metric"])][-6:]
    if len(base) < BASELINE:
        return None
    pb["experiment"] = {"id": f"x{len(pb['tested']) + 1}", "knob": knob, "value": value, "old": pb["knobs"][knob], "why": why,
                        "metric": spec["metric"], "margin": spec["margin"], "baseline": base,
                        "base": round(median(results[e][spec["metric"]] for e in base), 4), "episodes": []}
    playbook.change(pb, f"start test: {knob} = {value} (was {pb['knobs'][knob]})", why, now, experiment=pb["experiment"]["id"])
    return pb["experiment"]


def judge(pb: dict, results: dict[int, dict], now=None) -> dict | None:
    """Close the running experiment once its videos are measured: keep the change or go back."""
    x = pb["experiment"]
    if not x:
        return None
    done = [e for e in x["episodes"] if e in results]
    vals = [results[e][x["metric"]] for e in done if usable(results[e], x["metric"])]
    if len(vals) < TEST and not (len(done) == len(x["episodes"]) >= MAX_TEST):
        return None
    if len(vals) < TEST:
        verdict, got = "inconclusive", None
    else:
        got = round(median(vals), 4)
        better = sum(v > x["base"] for v in vals)
        verdict = "adopted" if got >= x["base"] * (1 + x["margin"]) and better * 3 >= len(vals) * 2 else "rejected"
    x.update(verdict=verdict, got=got, t=round(now or 0))
    if verdict == "adopted":
        pb["knobs"][x["knob"]] = x["value"]
    pb["tested"].append(x)
    pb["experiment"] = None
    playbook.change(pb, f"{verdict}: {x['knob']} = {x['value']}",
                    f"{x['metric']} median {got} on EP {done} against {x['base']} on EP {x['baseline']}", now, experiment=x["id"])
    return x


def knobs_for_next(pb: dict, episode: int) -> dict:
    """Settings for a newly planned episode; joins it to the running test while that needs videos."""
    knobs, x = dict(pb["knobs"]), pb["experiment"]
    if x and episode not in x["episodes"]:
        waiting = x.get("waiting_for_data") or 0
        if len(x["episodes"]) < TEST + waiting and len(x["episodes"]) < MAX_TEST:
            x["episodes"].append(episode)
    if x and episode in x["episodes"]:
        knobs[x["knob"]] = x["value"]
    return knobs


def widen(pb: dict, results: dict[int, dict]) -> None:
    """Videos with too few views cannot count for a percentage: let the test take replacements."""
    x = pb["experiment"]
    if x:
        x["waiting_for_data"] = sum(1 for e in x["episodes"] if e in results and not usable(results[e], x["metric"]))
