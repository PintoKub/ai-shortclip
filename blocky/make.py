#!/usr/bin/env python3
"""Blocky ShortClip: Thai blocky-avatar comedy shorts from zero.

  python3 blocky/make.py new     --series huss-town --ep 2 --idea "..."   # writer ⇄ critic → director, then stops for you
  python3 blocky/make.py direct  blocky/series/huss-town/ep2              # director only (you edited the script)
  python3 blocky/make.py check   blocky/series/huss-town/ep2 [--script]   # gates only (free)
  python3 blocky/make.py approve blocky/series/huss-town/ep2              # you: script is OK
  python3 blocky/make.py build   blocky/series/huss-town/ep2              # voice → timeline → look → mix → render → QA → snaps → cover
  python3 blocky/make.py cover   EPDIR [--note "..."]                    # Claude designs 3 covers and picks one
  python3 blocky/make.py build   EPDIR --only render|audio|qa|snap|cover  # one stage
  python3 blocky/make.py review  EPDIR                                    # Visual QA report only, changes nothing
  python3 blocky/make.py preview EPDIR                                    # scrub the episode in a browser

Outputs (git-ignored) go to EPDIR/out/: timeline.json, mix.wav, draft.mp4, cover.png, snaps/, qa.json,
and events.jsonl (live activity, shown on the dashboard's Blocky Studio page).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(HERE))

from pipeline import agents, audio, covers, playbook, timeline, tts, validate  # noqa: E402
from pipeline.events import Events  # noqa: E402

STAGES = ["voice", "timeline", "look", "audio", "render", "qa", "snap", "cover"]
AGENT = {"writer": "writer", "gate": "gate", "voice": "voice", "timeline": "director", "audio": "sound",
         "render": "animator", "qa": "qa", "snap": "animator", "cover": "designer"}


class GateError(RuntimeError):
    pass


def load(p: Path):
    return json.loads(p.read_text())


def channel_cfg(epdir: Path) -> dict:
    p = epdir.parent / "channel.json"
    return load(p) if p.exists() else {}


def problems_of(epdir: Path, script_only: bool = False) -> list[str]:
    """The gate as a list, for agents: a broken or missing file is a problem, not a crash."""
    script = agents.read_json(epdir / "script.json")
    shots = None if script_only else agents.read_json(epdir / "shots.json")
    if script is None or (shots is None and not script_only):
        return [f"{'script' if script is None else 'shots'}.json is missing or not valid JSON"]
    try:
        return validate.check(script, shots, epdir.parent.name, int(epdir.name.removeprefix("ep")), channel_cfg(epdir),
                              agents.read_json(epdir / "facts.json"), playbook.episode_flow(epdir).get("knobs"))
    except (KeyError, TypeError, AttributeError) as exc:
        return [f"file has the wrong shape: {type(exc).__name__} {exc}"]


def gate(epdir: Path, ev: Events | None = None) -> tuple[dict, dict]:
    script, shots = load(epdir / "script.json"), load(epdir / "shots.json")
    facts = load(epdir / "facts.json") if (epdir / "facts.json").exists() else None
    problems = validate.check(script, shots, epdir.parent.name, int(epdir.name.removeprefix("ep")), channel_cfg(epdir), facts,
                              playbook.episode_flow(epdir).get("knobs"))
    if ev:
        ev.emit("gate", ok=not problems, problems=problems, lines=len(script["lines"]))
    if problems:
        print("✗ gate failed:", *problems, sep="\n  - ")
        raise GateError("gate failed: " + "; ".join(problems[:3]))
    print(f"✓ script + shots pass ({len(script['lines'])} lines)")
    return script, shots


def stage_voice(epdir, script, cfg, ev):
    voice = cfg.get("voice", {"engine": "gtranslate", "speed": 1.2})
    wavs, n = {}, len(script["lines"])
    for i, line in enumerate(script["lines"], 1):
        own = {k: x for k, x in cfg.get("voices", {}).get(line.get("voice"), {}).items() if k != "speaker"}
        v = {**voice, **own}
        v["speed"] = line.get("speed", v.get("speed", 1.0))
        if line.get("take"):  # say this line again, differently (local voices)
            v["take"] = line["take"]
        wavs[line["id"]] = tts.synth_line(line["text"], epdir / "out/voice", v)
        d = tts.duration(wavs[line["id"]])
        ev.progress("voice", i, n, f"{line['id']} {d:.1f}s · {line['text']}", line=line["id"])
        print(f"  voice {line['id']} {d:.2f}s  {line['text']}")
    tts.finish()
    return wavs


def stage_timeline(epdir, script, shots, wavs, cfg, ev):
    durs = {k: tts.duration(v) for k, v in wavs.items()}
    tl = timeline.build(script, shots, durs, cfg)
    problems = validate.check_timeline(tl, playbook.limits(epdir)["seconds"])
    (epdir / "out/timeline.json").write_text(json.dumps(tl, ensure_ascii=False, indent=1))
    msg = (f"ยาว {tl['duration']:.1f} วิ · ชื่อเรื่องจบที่ {tl['lines'][0]['end']:.2f} วิ · "
           f"{tl['signature']['word']} {len(tl['huss'])} ครั้ง · ลูกบาส {len(tl['bounces'])} ครั้ง")
    ev.say("timeline", msg, duration=tl["duration"])
    print("  timeline", msg)
    if problems:
        print("✗ timeline gate:", *problems, sep="\n  - ")
        raise GateError("; ".join(problems))
    return tl


def node(ev: Events, *args):
    env = {**os.environ, "BLOCKY_EVENTS": str(ev.path)}
    subprocess.run(["node", str(HERE / "engine/render.cjs"), *map(str, args)], check=True, env=env)


def look_key(epdir: Path) -> str:
    """Changes when anything Visual QA judged could look different."""
    files = [epdir / "script.json", epdir / "shots.json", epdir.parent / "channel.json"]
    return hashlib.sha256(b"\0".join(f.read_bytes() for f in files if f.exists())).hexdigest()[:16]


def look_at(epdir: Path, script: dict, tl: dict, lines: list[str], purse, ev) -> list[dict]:
    """Snapshots + geometry audit + Visual QA of `lines`. Every returned fault names its shot."""
    node(ev, "snap", epdir)
    look = epdir / "out/look"
    look.mkdir(exist_ok=True)
    pics = {}
    for f in (epdir / "out/snaps").glob("*.png"):
        pics[f.stem.split("_", 1)[1]] = look / f"{f.stem.split('_', 1)[1]}.jpg"
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(f), "-vf", "scale=540:-1", "-q:v", "3",
                        str(pics[f.stem.split("_", 1)[1]])], check=True)
    found = [f for f in agents.audit_faults(agents.read_json(epdir / "out/audit.json")) if f["line"] in lines]
    todo, report = list(lines), epdir / "out/visual_review.json"
    for _ in range(2):  # a second pass only for pictures it did not open the first time
        report.unlink(missing_ok=True)
        r = agents.run(ev, "look", "clip-visual-qa", "Pictures to review:\n" + "\n".join(
            f"- {pics[l].relative_to(ROOT)}" for l in todo), epdir, purse, tools="Read", schema=agents.LOOK_SCHEMA,
                       files=agents.material("look", epdir, todo))
        a = r["answer"]
        review = {"shots": [{"line": l, "faults": [f for f in a.get("faults", []) if f.get("line") == l]}
                            for l in dict.fromkeys([*a.get("looked", []), *(f.get("line") for f in a.get("faults", []))])]}
        report.write_text(json.dumps(review, ensure_ascii=False, indent=1), encoding="utf-8")
        faults, todo = agents.visual_faults(review, todo, pics, r["reads"])
        found += [{**f, "by": "eyes"} for f in faults]
        if not todo:
            return found
    raise GateError("Visual QA did not look at: " + ", ".join(todo))


def stage_look(epdir, script, wavs, cfg, tl, ev, fix_rounds: int = 2):
    """Look, let the director repair the faulty shots, look again. Faults that survive are reported, not hidden."""
    purse = agents.Purse(cfg.get("budget_usd", 2.0))
    lines, history = [l["id"] for l in script["lines"]], []
    check_now = lines
    for turn in range(fix_rounds + 2):
        faults = look_at(epdir, script, tl, check_now, purse, ev)
        history.append(faults)
        (epdir / "out/look.json").write_text(json.dumps({"key": look_key(epdir), "rounds": history, "open": faults, "cost_usd": round(purse.spent, 4)},
                                                        ensure_ascii=False, indent=1))
        ev.say("look", f"รอบ {turn + 1}: ดู {len(check_now)} ช็อต พบ {len(faults)} จุด", faults=len(faults))
        print(f"  look round {turn + 1}: {len(check_now)} shots, {len(faults)} faults")
        for f in faults:
            print(f"    {f['line']} {f['kind']} ({f['by']}): {f.get('detail', '')}")
            if turn == 0 and f["kind"] != "word_split" and fix_rounds:  # the director's first try is what must improve
                agents.note(epdir, "director", "look", f["kind"], f.get("detail", ""), f["line"])
        spelling = all(f["kind"] == "word_split" for f in faults)  # mended without the director, so one more look is cheap
        if not faults or not fix_rounds or turn > fix_rounds or (turn == fix_rounds and not spelling):
            break
        words = agents.learn_words(faults, script, HERE / "thai_words.txt")
        rest = [f for f in faults if f["kind"] != "word_split"]
        before = load(epdir / "shots.json")
        if rest:
            backup = (epdir / "shots.json").read_text()
            agents.run(ev, "director", "clip-director", "Repair mode. Faults (JSON):\n" + json.dumps(rest, ensure_ascii=False)
                       + "\nChange only these shots in shots.json. Read it and all their pictures in one message.",
                       epdir, purse, files=agents.material("director", epdir))
            bad = problems_of(epdir)
            if bad:
                (epdir / "shots.json").write_text(backup)
                raise GateError("director repair broke the gate, old shots restored: " + "; ".join(bad[:3]))
        after = load(epdir / "shots.json")
        changed = [a["line"] for a, b in zip(after["shots"], before["shots"]) if a != b]
        spelled = [l["id"] for l in script["lines"] if any(w in l["text"] for w in words)]
        check_now = [l for l in lines if l in {*changed, *spelled, *(f["line"] for f in rest)}]
        if not check_now:
            break
        tl = stage_timeline(epdir, script, after, wavs, cfg, ev)
    return tl


def build(epdir: Path, only: str | None, force: bool):
    ev = Events(epdir)
    stages = [only] if only else STAGES
    ev.start("build" + (f" --only {only}" if only else ""), ["gate", *stages])
    try:
        with ev.stage("gate", "gate", "ตรวจบทและช็อต"):
            script, shots = gate(epdir, ev)
            if not (epdir / "APPROVED").exists() and not force:
                raise GateError("ยังไม่ได้อนุมัติบท: อ่าน script แล้วกดอนุมัติก่อน")
        cfg = channel_cfg(epdir)
        run = (lambda s: s == only) if only else (lambda s: True)
        tl_path = epdir / "out/timeline.json"
        if run("voice") or run("timeline") or run("look") or run("audio") or not tl_path.exists():
            with ev.stage("voice", "voice", f"อัดเสียงพากย์ {len(script['lines'])} บรรทัด"):
                wavs = stage_voice(epdir, script, cfg, ev)
            with ev.stage("timeline", "director", "วางเวลา ช็อต เสียงประจำช่อง เพลง"):
                tl = stage_timeline(epdir, script, shots, wavs, cfg, ev)
            seen = agents.read_json(epdir / "out/look.json") or {}
            if not only and cfg.get("visual_qa") and seen.get("key") == look_key(epdir) and not seen.get("open"):
                ev.say("look", "ดูครบแล้วและไม่มีอะไรเปลี่ยน ข้าม")
                print("  look: already clean and unchanged, skipped (force with --only look)")
            elif only == "look" or (not only and cfg.get("visual_qa")):
                with ev.stage("look", "look", "ถ่ายทุกช็อต ให้ Visual QA ดู แล้วแก้ก่อนเรนเดอร์"):
                    tl = stage_look(epdir, script, wavs, cfg, tl, ev)
            if run("audio") or not (epdir / "out/mix.wav").exists():
                with ev.stage("audio", "sound", "สังเคราะห์เสียงประกอบ เพลง แล้วมิกซ์"):
                    audio.mix(tl, wavs, epdir / "out/mix.wav")
                    ev.say("audio", "mix.wav พร้อม (−14 LUFS)")
        if run("render"):
            with ev.stage("render", "animator", "เรนเดอร์ทีละเฟรม"):
                node(ev, "video", epdir)
        if run("qa"):
            with ev.stage("qa", "qa", "ตรวจขนาด fps ความยาว ความดัง"):
                qa = validate.qa_video(epdir / "out/draft.mp4", playbook.limits(epdir)["seconds"])
                (epdir / "out/qa.json").write_text(json.dumps(qa, ensure_ascii=False, indent=1))
                ev.emit("qa", **qa)
                print(("✓" if qa["passed"] else "✗"), "QA", json.dumps(qa, ensure_ascii=False))
                if not qa["passed"]:
                    raise GateError("QA ไม่ผ่าน: " + ", ".join(k for k, v in qa.get("checks", {}).items() if not v))
        if run("snap"):
            with ev.stage("snap", "animator", "ถ่ายภาพทุกช็อต"):
                node(ev, "snap", epdir)
        if run("cover"):
            with ev.stage("cover", "designer", "ทำปก"):
                if (epdir / "cover.json").exists() and not covers.load(epdir):  # the shots changed under it
                    (epdir / "cover.json").unlink()
                node(ev, "cover", epdir)
    except BaseException as exc:
        ev.end(False, str(exc))
        raise
    ev.end(True, "เสร็จ")
    print("done:", epdir / "out")


def work(ev, stage: str, skill: str, task: str, epdir: Path, purse, model, script_only: bool):
    """Run an agent that must leave a gate-clean file; give it the gate's words once if it did not."""
    for attempt in range(2):
        agents.run(ev, stage, skill, task, epdir, purse, model=model, files=agents.material(stage, epdir))
        bad = problems_of(epdir, script_only)
        if not bad:
            return
        for b in bad[:6]:
            agents.note(epdir, stage, "gate", b, b)
        task = "The gate still refuses the file. Fix exactly these problems:\n- " + "\n- ".join(bad)
    raise GateError(f"{stage}: gate still fails: " + "; ".join(bad[:3]))


def cmd_cover(epdir: Path, model: str | None, note: str):
    if not (epdir / "out/timeline.json").exists():
        raise GateError("build the clip first")
    ev = Events(epdir)
    ev.start("cover", ["cover"])
    try:
        with ev.stage("cover", "designer", "ออกแบบปก 3 แบบ"):
            usd = covers.design(epdir, ev, lambda d: node(ev, "cover", d), model, note)
    except BaseException as exc:
        ev.end(False, str(exc))
        raise
    ev.end(True, "เสร็จ")
    print(f"covers ready (${usd:.2f}):", epdir / "out/cover_sheet.jpg")


def cmd_new(series: str, ep: int, idea: str, model: str | None, revise: str = "", rounds: int = 2, strict: bool = False):
    sdir = HERE / "series" / series
    epdir = sdir / f"ep{ep}"
    epdir.mkdir(parents=True, exist_ok=True)
    purse, review_file = agents.Purse(channel_cfg(epdir).get("budget_usd", 2.0)), epdir / "review.json"
    ev = Events(epdir)
    ev.start("new", ["writer", "critic", "director", "gate"])
    try:
        review_file.unlink(missing_ok=True)  # a verdict on an older script must not count
        fixes = []
        for turn in range(1, rounds + 1):
            with ev.stage("writer", "writer", f"เขียนบท EP.{ep} รอบ {turn}"):
                task = f"Series {series}, episode {ep}. Extra idea from the owner: {idea or '-'}\n" + (
                    f"Revise the existing script.json. What must change: {revise}\nKeep everything else." if turn == 1 and revise else
                    "Write a new script.json." if turn == 1 else "Revise script.json with EPDIR/review.json.")
                work(ev, "writer", "clip-writer", task, epdir, purse, model, True)
            with ev.stage("critic", "critic", f"วิจารณ์บท รอบ {turn}"):
                review_file.unlink(missing_ok=True)
                review = agents.run(ev, "critic", "clip-critic", f"This is round {turn}." + (
                    " Fixes you asked for last round: " + json.dumps(fixes, ensure_ascii=False) if fixes else ""), epdir, purse, model=model, tools="",
                    schema=agents.REVIEW_SCHEMA, files=agents.material("critic", epdir))["answer"]
                if not review.get("scores"):
                    raise GateError("critic gave no usable review")
                review_file.write_text(json.dumps({"round": turn, **review}, ensure_ascii=False, indent=1), encoding="utf-8")
                fixes = review.get("fixes", [])
                for f in fixes if turn == 1 else []:
                    agents.note(epdir, "writer", "critic", f.get("kind", "other"), f.get("problem", ""), f.get("line", ""))
                ev.say("critic", f"คะแนน {review['scores']} → {'ผ่าน' if agents.review_passes(review) else 'ให้แก้'}")
                print("  critic", json.dumps(review["scores"]), "pass" if agents.review_passes(review) else "revise")
            if agents.review_passes(review):
                break
        if review["scores"].get("safety", 0) < 9:
            raise GateError(f"critic: safety is below 9 after {rounds} rounds, read review.json")
        if strict and not agents.review_passes(review):  # shots and pictures of a weak script are wasted money
            raise GateError("critic not satisfied: " + " · ".join(f"{f.get('line', '')} {f.get('problem', '')}" for f in fixes)[:500])
        with ev.stage("director", "director", "แบ่งช็อต วางกล้องและตัวละคร"):
            work(ev, "director", "clip-director", "Write a new shots.json for this script.", epdir, purse, model, False)
        with ev.stage("gate", "gate", "ตรวจบทและช็อต"):
            gate(epdir, ev)
    except BaseException as exc:
        ev.end(False, str(exc))
        raise
    ev.end(True, "บทพร้อม รอคุณอนุมัติ")
    print(f"\nagents cost (notional): ${purse.spent:.2f}")
    if not agents.review_passes(review):
        print("! the critic still has wishes, see", review_file)
    print("next: read", epdir / "script.json", "then  python3 blocky/make.py approve", epdir)


def cmd_direct(epdir: Path, model: str | None, note: str = ""):
    ev, purse = Events(epdir), agents.Purse(channel_cfg(epdir).get("budget_usd", 2.0))
    ev.start("direct", ["director", "gate"])
    try:
        with ev.stage("director", "director", "แบ่งช็อต วางกล้องและตัวละคร"):
            work(ev, "director", "clip-director", f"The owner watched the video and wants this changed in shots.json: {note}\n"
                 "Change only what this needs." if note else "Write a new shots.json for this script.", epdir, purse, model, False)
        with ev.stage("gate", "gate", "ตรวจบทและช็อต"):
            gate(epdir, ev)
    except BaseException as exc:
        ev.end(False, str(exc))
        raise
    ev.end(True, "ช็อตพร้อม")


def cmd_review(epdir: Path):
    ev, cfg = Events(epdir), channel_cfg(epdir)
    ev.start("review", ["look"])
    try:
        with ev.stage("look", "look", "Visual QA ดูอย่างเดียว ไม่แก้"):
            script, shots = gate(epdir, ev)
            wavs = stage_voice(epdir, script, cfg, ev)
            stage_look(epdir, script, wavs, cfg, stage_timeline(epdir, script, shots, wavs, cfg, ev), ev, fix_rounds=0)
    except BaseException as exc:
        ev.end(False, str(exc))
        raise
    ev.end(True, "ดูครบทุกช็อต")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    n = sub.add_parser("new"); n.add_argument("--series", required=True); n.add_argument("--ep", type=int, required=True)
    n.add_argument("--idea", default=""); n.add_argument("--model")
    n.add_argument("--revise", default="", help="keep the script, change only this")
    n.add_argument("--rounds", type=int, default=2, choices=[1, 2, 3], help="writer/critic rounds")
    n.add_argument("--strict", action="store_true", help="stop before the shots if the critic is not satisfied")
    for name in ("check", "approve", "preview", "review", "direct", "cover"):
        q = sub.add_parser(name); q.add_argument("epdir", type=Path)
        if name == "check":
            q.add_argument("--script", action="store_true", help="script.json only")
        if name in ("direct", "cover"):
            q.add_argument("--model"); q.add_argument("--note", default="", help="what you want changed; other shots stay")
    b = sub.add_parser("build"); b.add_argument("epdir", type=Path)
    b.add_argument("--only", choices=STAGES); b.add_argument("--force", action="store_true")
    a = ap.parse_args()
    try:
        if a.cmd == "new":
            cmd_new(a.series, a.ep, a.idea, a.model, a.revise, a.rounds, a.strict)
        elif a.cmd == "review":
            cmd_review(a.epdir.resolve())
        elif a.cmd == "cover":
            cmd_cover(a.epdir.resolve(), a.model, a.note)
        elif a.cmd == "direct":
            cmd_direct(a.epdir.resolve(), a.model, a.note)
        elif a.cmd == "check" and (a.script or os.environ.get("CLAUDECODE")):
            # an agent checking its own work: no run events, they would hide the run it is part of
            bad = problems_of(a.epdir.resolve(), a.script)
            print("✗ gate failed:\n  - " + "\n  - ".join(bad) if bad else "✓ pass")
            sys.exit(2 if bad else 0)
        elif a.cmd == "check":
            ev = Events(a.epdir.resolve())
            ev.start("check", ["gate"])
            try:
                with ev.stage("gate", "gate", "ตรวจบทและช็อต"):
                    gate(a.epdir.resolve(), ev)
            except BaseException as exc:
                ev.end(False, str(exc)); raise
            ev.end(True, "ผ่าน")
        elif a.cmd == "approve":
            gate(a.epdir.resolve())
            (a.epdir / "APPROVED").write_text(os.environ.get("USER", "owner") + "\n")
            Events(a.epdir.resolve()).emit("approved", by=os.environ.get("USER", "owner"))
            print("approved:", a.epdir)
        elif a.cmd == "build":
            build(a.epdir.resolve(), a.only, a.force)
        elif a.cmd == "preview":
            subprocess.run(["node", str(HERE / "engine/render.cjs"), "serve", str(a.epdir.resolve())], check=True)
    except (GateError, agents.AgentError) as exc:
        print("✗", exc)
        sys.exit(2)


if __name__ == "__main__":
    main()
