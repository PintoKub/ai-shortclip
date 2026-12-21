#!/usr/bin/env python3
"""Blocky ShortClip: Thai blocky-avatar comedy shorts from zero.

  python3 blocky/make.py new     --series huss-town --ep 2 --idea "..."   # Claude writes script + shots, then stops
  python3 blocky/make.py check   blocky/series/huss-town/ep2              # gates only (free)
  python3 blocky/make.py approve blocky/series/huss-town/ep2              # you: script is OK
  python3 blocky/make.py build   blocky/series/huss-town/ep2              # voice → timeline → mix → render → QA → cover
  python3 blocky/make.py build   EPDIR --only render|audio|qa|snap|cover  # one stage
  python3 blocky/make.py preview EPDIR                                    # scrub the episode in a browser

Outputs (git-ignored) go to EPDIR/out/: timeline.json, mix.wav, draft.mp4, cover.png, snaps/, qa.json.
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

STAGES = ["voice", "timeline", "audio", "render", "qa", "snap", "cover"]


def load(p: Path):
    return json.loads(p.read_text())


def channel_cfg(epdir: Path) -> dict:
    p = epdir.parent / "channel.json"
    return load(p) if p.exists() else {}


def cmd_check(epdir: Path) -> tuple[dict, dict]:
    script, shots = load(epdir / "script.json"), load(epdir / "shots.json")
    problems = validate.check(script, shots, epdir.parent.name, int(epdir.name.removeprefix("ep")))
    if problems:
        print("✗ gate failed:")
        for p in problems:
            print("  -", p)
        sys.exit(2)
    print(f"✓ script + shots pass ({len(script['lines'])} lines)")
    return script, shots


def stage_voice(epdir, script, cfg):
    voice = cfg.get("voice", {"engine": "gtranslate", "speed": 1.2})
    wavs = {}
    for line in script["lines"]:
        v = {**voice, "speed": line.get("speed", voice.get("speed", 1.0))}
        wavs[line["id"]] = tts.synth_line(line["text"], epdir / "out/voice", v)
        print(f"  voice {line['id']} {tts.duration(wavs[line['id']]):.2f}s  {line['text']}")
    return wavs


def stage_timeline(epdir, script, shots, wavs):
    durs = {k: tts.duration(v) for k, v in wavs.items()}
    tl = timeline.build(script, shots, durs)
    problems = validate.check_timeline(tl)
    (epdir / "out/timeline.json").write_text(json.dumps(tl, ensure_ascii=False, indent=1))
    print(f"  timeline {tl['duration']:.2f}s, title ends {tl['lines'][0]['end']:.2f}s, "
          f"{len(tl['huss'])} huss, {len(tl['bounces'])} bounces")
    if problems:
        print("✗ timeline gate:", *problems, sep="\n  - ")
        sys.exit(2)
    return tl


def node(*args):
    subprocess.run(["node", str(HERE / "engine/render.cjs"), *map(str, args)], check=True)


def build(epdir: Path, only: str | None, force: bool):
    script, shots = cmd_check(epdir)
    if not (epdir / "APPROVED").exists() and not force:
        print("script not approved yet: read script.json, then  python3 blocky/make.py approve", epdir)
        sys.exit(3)
    (epdir / "out").mkdir(exist_ok=True)
    cfg = channel_cfg(epdir)
    run = (lambda s: s == only) if only else (lambda s: True)
    tl_path = epdir / "out/timeline.json"
    if run("voice") or run("timeline") or run("audio") or not tl_path.exists():
        wavs = stage_voice(epdir, script, cfg)
        tl = stage_timeline(epdir, script, shots, wavs)
        if run("audio") or not (epdir / "out/mix.wav").exists():
            audio.mix(tl, wavs, epdir / "out/mix.wav")
            print("  mix.wav written (-14 LUFS)")
    if run("render"):
        node("video", epdir)
    if run("qa"):
        qa = validate.qa_video(epdir / "out/draft.mp4")
        (epdir / "out/qa.json").write_text(json.dumps(qa, ensure_ascii=False, indent=1))
        print(("✓" if qa["passed"] else "✗"), "QA", json.dumps(qa, ensure_ascii=False))
        if not qa["passed"]:
            sys.exit(4)
    if run("snap"):
        node("snap", epdir)
    if run("cover"):
        node("cover", epdir)
    print("done:", epdir / "out")


def cmd_new(series: str, ep: int, idea: str, model: str | None):
    sdir = HERE / "series" / series
    epdir = sdir / f"ep{ep}"
    epdir.mkdir(parents=True, exist_ok=True)
    prompt = (HERE / "agents/writer.md").read_text()
    prompt += f"\n\n# งานนี้\nซีรีส์: {series}  ตอน: {ep}\nไอเดียเพิ่มเติม: {idea or '-'}\n"
    prompt += f"อ่าน series bible: {sdir / 'bible.json'}\n"
    prev = sorted(sdir.glob("ep*/script.json"))
    if prev:
        prompt += "ตัวอย่างตอนก่อน (ทำตามรูปแบบ): " + ", ".join(str(p) for p in prev[-2:]) + "\n"
    prompt += f"เขียนไฟล์: {epdir / 'script.json'} และ {epdir / 'shots.json'} แล้วรัน  python3 {HERE / 'make.py'} check {epdir}  จนผ่าน\n"
    cmd = ["claude", "-p", prompt, "--allowedTools", "Read,Write,Edit,Bash,Glob,Grep",
           "--output-format", "json", "--max-turns", "40"]
    if model:
        cmd += ["--model", model]
    res = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
    try:
        info = json.loads(res.stdout)
        print("writer cost (notional): $", info.get("total_cost_usd"))
    except json.JSONDecodeError:
        print(res.stdout[-2000:], res.stderr[-2000:])
    cmd_check(epdir)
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
    if a.cmd == "new":
        cmd_new(a.series, a.ep, a.idea, a.model)
    elif a.cmd == "check":
        cmd_check(a.epdir.resolve())
    elif a.cmd == "approve":
        cmd_check(a.epdir.resolve())
        (a.epdir / "APPROVED").write_text(os.environ.get("USER", "owner") + "\n")
        print("approved:", a.epdir)
    elif a.cmd == "build":
        build(a.epdir.resolve(), a.only, a.force)
    elif a.cmd == "preview":
        node("serve", a.epdir.resolve())


if __name__ == "__main__":
    main()
