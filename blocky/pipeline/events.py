"""Live activity log for the Studio page: one JSON object per line in EPDIR/out/events.jsonl.

Every run (CLI or dashboard) appends here, so the page can replay exactly what each agent/stage did.
"""
from __future__ import annotations

import json
import os
import time
from contextlib import contextmanager
from pathlib import Path


class Events:
    def __init__(self, epdir: Path):
        self.out = Path(epdir) / "out"
        self.out.mkdir(parents=True, exist_ok=True)
        self.path = self.out / "events.jsonl"
        self.run = self.out / "run.json"

    def emit(self, kind: str, **kw):
        rec = {"t": round(time.time(), 3), "kind": kind, **kw}
        with self.path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
        return rec

    def start(self, cmd: str, stages: list[str]):
        self.run.write_text(json.dumps({"pid": os.getpid(), "cmd": cmd, "stages": stages, "started": time.time()}))
        self.emit("run_start", cmd=cmd, stages=stages, pid=os.getpid())

    def end(self, ok: bool, msg: str = ""):
        self.emit("run_end", ok=ok, msg=msg)
        try:
            info = json.loads(self.run.read_text())
            info.update(ended=time.time(), ok=ok, msg=msg)
            self.run.write_text(json.dumps(info))
        except (OSError, ValueError):
            pass

    @contextmanager
    def stage(self, name: str, agent: str, msg: str = ""):
        t0 = time.time()
        self.emit("stage_start", stage=name, agent=agent, msg=msg)
        try:
            yield self
        except BaseException as exc:
            self.emit("stage_end", stage=name, ok=False, secs=round(time.time() - t0, 1),
                      msg=str(exc) or type(exc).__name__)
            raise
        self.emit("stage_end", stage=name, ok=True, secs=round(time.time() - t0, 1))

    def say(self, stage: str, msg: str, **kw):
        return self.emit("log", stage=stage, msg=msg, **kw)

    def progress(self, stage: str, done: int, total: int, msg: str = "", **kw):
        return self.emit("progress", stage=stage, done=done, total=total, msg=msg, **kw)
