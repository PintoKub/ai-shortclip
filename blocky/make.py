#!/usr/bin/env python3
"""Blocky ShortClip: Thai blocky-avatar comedy shorts from zero.

  python3 blocky/make.py new     --series huss-town --ep 2 --idea "..."   # Claude writes script + shots, then stops
  python3 blocky/make.py check   blocky/series/huss-town/ep2              # gates only (free)
  python3 blocky/make.py approve blocky/series/huss-town/ep2              # you: script is OK
  python3 blocky/make.py build   blocky/series/huss-town/ep2              # voice → timeline → mix → render → QA → snaps → cover
  python3 blocky/make.py build   EPDIR --only render|audio|qa|snap|cover  # one stage
  python3 blocky/make.py preview EPDIR                                    # scrub the episode in a browser

Outputs (git-ignored) go to EPDIR/out/: timeline.json, mix.wav, draft.mp4, cover.png, snaps/, qa.json,
and events.jsonl (live activity, shown on the dashboard's Blocky Studio page).
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(HERE))

from pipeline import audio, timeline, tts, validate  # noqa: E402
from pipeline.events import Events  # noqa: E402

STAGES = ["voice", "timeline", "audio", "render", "qa", "snap", "cover"]
AGENT = {"writer": "writer", "gate": "gate", "voice": "voice", "timeline": "director", "audio": "sound",
         "render": "animator", "qa": "qa", "snap": "animator", "cover": "designer"}


class GateError(RuntimeError):
    code = 2


def load(p: Path):
    return json.loads(p.read_text())


def channel_cfg(epdir: Path) -> dict:
    p = epdir.parent / "channel.json"
    return load(p) if p.exists() else {}


def gate(epdir: Path, ev: Events | None = None) -> tuple[dict, dict]:
    script, shots = load(epdir / "script.json"), load(epdir / "shots.json")
    problems = validate.check(script, shots, epdir.parent.name, int(epdir.name.removeprefix("ep")))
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
        v = {**voice, "speed": line.get("speed", voice.get("speed", 1.0))}
        wavs[line["id"]] = tts.synth_line(line["text"], epdir / "out/voice", v)
        d = tts.duration(wavs[line["id"]])
        ev.progress("voice", i, n, f"{line['id']} {d:.1f}s · {line['text']}", line=line["id"])
        print(f"  voice {line['id']} {d:.2f}s  {line['text']}")
    return wavs


def stage_timeline(epdir, script, shots, wavs, ev):
    durs = {k: tts.duration(v) for k, v in wavs.items()}
    tl = timeline.build(script, shots, durs)
    problems = validate.check_timeline(tl)
    (epdir / "out/timeline.json").write_text(json.dumps(tl, ensure_ascii=False, indent=1))
    msg = (f"ยาว {tl['duration']:.1f} วิ · ชื่อเรื่องจบที่ {tl['lines'][0]['end']:.2f} วิ · "
           f"ฮึส {len(tl['huss'])} ครั้ง · ลูกบาส {len(tl['bounces'])} ครั้ง")
    ev.say("timeline", msg, duration=tl["duration"])
    print("  timeline", msg)
    if problems:
        print("✗ timeline gate:", *problems, sep="\n  - ")
        raise GateError("; ".join(problems))
    return tl


def node(ev: Events, *args):
    env = {**os.environ, "BLOCKY_EVENTS": str(ev.path)}
    subprocess.run(["node", str(HERE / "engine/render.cjs"), *map(str, args)], check=True, env=env)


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
        if run("voice") or run("timeline") or run("audio") or not tl_path.exists():
            with ev.stage("voice", "voice", f"อัดเสียงพากย์ {len(script['lines'])} บรรทัด"):
                wavs = stage_voice(epdir, script, cfg, ev)
            with ev.stage("timeline", "director", "วางเวลา ช็อต ฮึส ลูกบาส เพลง"):
                tl = stage_timeline(epdir, script, shots, wavs, ev)
            if run("audio") or not (epdir / "out/mix.wav").exists():
                with ev.stage("audio", "sound", "สังเคราะห์ฮึส ลูกบาส เพลง แล้วมิกซ์"):
                    audio.mix(tl, wavs, epdir / "out/mix.wav")
                    ev.say("audio", "mix.wav พร้อม (−14 LUFS)")
        if run("render"):
            with ev.stage("render", "animator", "เรนเดอร์ทีละเฟรม"):
                node(ev, "video", epdir)
        if run("qa"):
            with ev.stage("qa", "qa", "ตรวจขนาด fps ความยาว ความดัง"):
                qa = validate.qa_video(epdir / "out/draft.mp4")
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
                node(ev, "cover", epdir)
    except BaseException as exc:
        ev.end(False, str(exc))
        raise
    ev.end(True, "เสร็จ")
    print("done:", epdir / "out")


TOOL_TH = {"Read": "อ่าน", "Write": "เขียน", "Edit": "แก้", "Glob": "ค้นไฟล์", "Grep": "ค้นคำ", "Bash": "รันคำสั่ง"}


def _describe(name: str, inp: dict) -> str:
    if name in ("Read", "Write", "Edit"):
        return f"{TOOL_TH[name]} {Path(inp.get('file_path', '')).name}"
    if name == "Bash":
        cmd = str(inp.get("command", ""))
        return "ตรวจงานด้วย gate" if "make.py check" in cmd else f"รันคำสั่ง: {cmd[:70]}"
    return f"{TOOL_TH.get(name, name)} {inp.get('pattern', '')}".strip()


def cmd_new(series: str, ep: int, idea: str, model: str | None):
    sdir = HERE / "series" / series
    epdir = sdir / f"ep{ep}"
    epdir.mkdir(parents=True, exist_ok=True)
    ev = Events(epdir)
    ev.start("new", ["writer", "gate"])
    try:
        with ev.stage("writer", "writer", f"Claude เขียนบท EP.{ep}" + (f": {idea}" if idea else "")):
            prompt = (HERE / "agents/writer.md").read_text()
            prompt += f"\n\n# งานนี้\nซีรีส์: {series}  ตอน: {ep}\nไอเดียเพิ่มเติม: {idea or '-'}\n"
            prompt += f"อ่าน series bible: {sdir / 'bible.json'}\n"
            prev = sorted(p for p in sdir.glob("ep*/script.json") if p.parent != epdir)
            if prev:
                prompt += "ตัวอย่างตอนก่อน (ทำตามรูปแบบ): " + ", ".join(str(p) for p in prev[-2:]) + "\n"
            prompt += (f"เขียนไฟล์: {epdir / 'script.json'} และ {epdir / 'shots.json'} แล้วรัน  "
                       f"python3 {HERE / 'make.py'} check {epdir}  จนผ่าน\n")
            cmd = ["claude", "-p", prompt, "--allowedTools", "Read,Write,Edit,Bash,Glob,Grep",
                   "--output-format", "stream-json", "--verbose", "--max-turns", "40"]
            if model:
                cmd += ["--model", model]
            proc = subprocess.Popen(cmd, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            cost = None
            for raw in proc.stdout:  # stream-json: one event per line, shown live on the Studio page
                try:
                    m = json.loads(raw)
                except ValueError:
                    continue
                if m.get("type") == "assistant":
                    for c in m.get("message", {}).get("content", []):
                        if c.get("type") == "tool_use":
                            ev.emit("agent", stage="writer", tool=c["name"], msg=_describe(c["name"], c.get("input") or {}))
                        elif c.get("type") == "text" and c.get("text", "").strip():
                            ev.emit("agent_say", stage="writer", msg=c["text"].strip()[:300])
                elif m.get("type") == "result":
                    cost = m.get("total_cost_usd")
                    ev.emit("agent_done", stage="writer", cost_usd=cost, turns=m.get("num_turns"),
                            ok=not m.get("is_error"))
            proc.wait()
            if proc.returncode:
                raise RuntimeError(f"claude exited {proc.returncode}: {proc.stderr.read()[-500:]}")
            print("writer cost (notional): $", cost)
        with ev.stage("gate", "gate", "ตรวจบทและช็อต"):
            gate(epdir, ev)
    except BaseException as exc:
        ev.end(False, str(exc))
        raise
    ev.end(True, "บทพร้อม รอคุณอนุมัติ")
    print("\nnext: read", epdir / "script.json", "then  python3 blocky/make.py approve", epdir)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    n = sub.add_parser("new"); n.add_argument("--series", required=True); n.add_argument("--ep", type=int, required=True)
    n.add_argument("--idea", default=""); n.add_argument("--model")
    for name in ("check", "approve", "preview"):
        sub.add_parser(name).add_argument("epdir", type=Path)
    b = sub.add_parser("build"); b.add_argument("epdir", type=Path)
    b.add_argument("--only", choices=STAGES); b.add_argument("--force", action="store_true")
    a = ap.parse_args()
    try:
        if a.cmd == "new":
            cmd_new(a.series, a.ep, a.idea, a.model)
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
    except GateError as exc:
        print("✗", exc)
        sys.exit(exc.code)


if __name__ == "__main__":
    main()
