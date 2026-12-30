"""Models from other providers, one choice per agent.

  python3 -m shortclip.providers list                       # providers, models, what each model can do
  python3 -m shortclip.providers fetch route                # model ids the provider offers
  python3 -m shortclip.providers add   route:MODEL [--price-in 0.3 --price-out 1.2]
  python3 -m shortclip.providers test  route:MODEL          # real calls: Thai + JSON, files, pictures, web search
  python3 -m shortclip.providers use   packager route:MODEL # refused if the test shows the model cannot do that job

Agents keep running in Claude Code; only the address, key and model behind it change. The provider must speak the
Anthropic Messages API (POST /v1/messages), which LiteLLM-style gateways and Ollama do.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import random
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/@:+-]{0,120}$")
# what a role cannot do without. Everything else about a model (is the Thai funny?) only a person or the critic can judge
NEEDS = {"writer": ("thai", "files"), "critic": ("thai", "files"), "director": ("files",), "look": ("files", "image"),
         "research": ("thai", "search"), "packager": ("thai",), "analyst": ("thai",),
         "animator": ("files", "image"), "planner": ("thai", "files"), "thumbnail": ("thai", "files", "image")}
ABILITY_TH = {"thai": "ภาษาไทย + JSON", "files": "อ่านเขียนไฟล์", "image": "ดูภาพ", "search": "ค้นเว็บ"}


class ProviderError(ValueError):
    pass


def path_of(root=ROOT) -> Path:
    return Path(root) / "config/providers.json"


def load(root=ROOT) -> dict:
    try:
        data = json.loads(path_of(root).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    return {k: v for k, v in data.items() if isinstance(v, dict)}


def _save(root, providers: dict) -> None:
    p = path_of(root)
    try:
        note = json.loads(p.read_text(encoding="utf-8")).get("note", "")
    except FileNotFoundError:
        note = ""
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps({"note": note, **providers}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    tmp.replace(p)


def split(model: str, root=ROOT) -> tuple[str, str] | None:
    """'route:deepseek' → ('route', 'deepseek'); a plain Claude name → None."""
    name, sep, mid = str(model).partition(":")
    return (name, mid) if sep and name in load(root) else None


def spec_of(model: str, root=ROOT) -> dict | None:
    pm = split(model, root)
    return next((m for m in load(root)[pm[0]].get("models", []) if m["id"] == pm[1]), None) if pm else None


def key_of(provider: dict) -> str:
    return os.environ.get(provider.get("key_env", ""), "").strip()


def launch(model: str, env: dict, root=ROOT) -> tuple[str, dict]:
    """→ (model name for --model, environment for Claude Code). Claude names pass through untouched.

    For another provider every Claude setting and token is removed first and the config folder is separate, so your
    Claude login can never be sent there. There is no silent fallback: a missing key is an error."""
    if ":" in model and not split(model, root):
        raise ProviderError(f"unknown provider in {model!r} (config/providers.json)")
    pm = split(model, root)
    if not pm:
        return model, env
    p = load(root)[pm[0]]
    if not str(p.get("base_url", "")).startswith(("https://", "http://127.0.0.1", "http://localhost", "http://host.docker.internal")):
        raise ProviderError(f"{pm[0]}: base_url must be https (or this machine)")
    key = key_of(p)
    if not key:
        raise ProviderError(f"no key for {p.get('label', pm[0])}: put {p.get('key_env')}=... in .env")
    clean = {k: v for k, v in env.items() if not k.startswith(("CLAUDE", "ANTHROPIC"))}
    home = Path(root) / "db/claude-provider" / pm[0]
    home.mkdir(parents=True, exist_ok=True)
    mid = pm[1]
    clean.update(ANTHROPIC_BASE_URL=p["base_url"].rstrip("/").removesuffix("/v1"), ANTHROPIC_AUTH_TOKEN=key, CLAUDE_CONFIG_DIR=str(home),
                 ANTHROPIC_DEFAULT_OPUS_MODEL=mid, ANTHROPIC_DEFAULT_SONNET_MODEL=mid, ANTHROPIC_DEFAULT_HAIKU_MODEL=mid,
                 ANTHROPIC_SMALL_FAST_MODEL=mid, CLAUDE_CODE_SUBAGENT_MODEL=mid,
                 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="1", CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS="1")
    return mid, clean


def cost_of(model: str, result: dict | None, root=ROOT) -> tuple[float, bool]:
    """→ (USD, exact). Claude Code only knows Claude's prices, so use ours when they are set."""
    claimed = float((result or {}).get("total_cost_usd") or 0)
    if not split(model, root):
        return claimed, True
    s, u = spec_of(model, root) or {}, (result or {}).get("usage") or {}
    if s.get("price_in") is None or s.get("price_out") is None:
        return claimed, False
    cached = s.get("price_cached", s["price_in"])
    usd = (((u.get("input_tokens") or 0) + (u.get("cache_creation_input_tokens") or 0)) * s["price_in"]
           + (u.get("cache_read_input_tokens") or 0) * cached + (u.get("output_tokens") or 0) * s["price_out"]) / 1e6
    return usd, True


def choices(root=ROOT) -> list[dict]:
    out = []
    for name, p in load(root).items():
        for m in p.get("models", []):
            can = [ABILITY_TH[a] for a, ok in (m.get("tested") or {}).get("can", {}).items() if ok]
            out.append({"id": f"{name}:{m['id']}", "label": f"{m['id']} — {p.get('label', name)}" + (f" ({', '.join(can)})" if can else " (ยังไม่ทดสอบ)")})
    return out


def missing_for(role: str, model: str, root=ROOT) -> list[str]:
    """Abilities this role needs and the model has not proved. Claude models are trusted."""
    if not split(model, root):
        return []
    can = ((spec_of(model, root) or {}).get("tested") or {}).get("can", {})
    return [a for a in NEEDS.get(role, ("thai", "files")) if not can.get(a)]


def add(model: str, price_in=None, price_out=None, root=ROOT) -> dict:
    providers, pm = load(root), split(model, root)
    if not pm or not ID.match(pm[1]):
        raise ProviderError("write it as provider:model, for example route:deepseek-v4.1-flash")
    prices = {}
    for k, v in (("price_in", price_in), ("price_out", price_out)):
        if v not in (None, ""):
            prices[k] = float(v)
            if not 0 <= prices[k] <= 1000:
                raise ProviderError("price is USD per million tokens, 0–1000")
    models = providers[pm[0]].setdefault("models", [])
    m = next((x for x in models if x["id"] == pm[1]), None)
    if not m:
        m = {"id": pm[1]}
        models.append(m)
    m.update(prices)
    _save(root, providers)
    return m


def fetch(name: str, root=ROOT, http=None) -> list[str]:
    """Model ids the provider lists at /v1/models."""
    import requests
    p = load(root).get(name)
    if not p:
        raise ProviderError(f"unknown provider {name}")
    r = (http or requests).get(p["base_url"].rstrip("/").removesuffix("/v1") + "/v1/models", timeout=30,
                               headers={"Authorization": f"Bearer {key_of(p)}"} if key_of(p) else {}, allow_redirects=False)
    if r.status_code != 200:
        raise ProviderError(f"{p.get('label', name)} answered HTTP {r.status_code}" + (" (key missing or wrong)" if r.status_code in (401, 403) else ""))
    return sorted({str(m.get("id", "")).removeprefix("models/") for m in r.json().get("data", []) if m.get("id")})


# ---------------------------------------------------------------- the test: four real little jobs

def _claude(model: str, prompt: str, tools: str, cwd: Path, schema: dict | None, root) -> dict:
    from .external import process_env
    mid, env = launch(model, process_env(require_key=False), root)
    cmd = ["claude", "-p", prompt, "--model", mid, "--tools", tools, "--allowedTools", tools, "--max-turns", "12",
           "--output-format", "stream-json", "--verbose", "--strict-mcp-config"] + (["--json-schema", json.dumps(schema)] if schema else [])
    p = subprocess.run(cmd, cwd=cwd, env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=150)
    rows = [json.loads(x) for x in p.stdout.splitlines() if x.startswith("{")]
    res = next((r for r in rows if r.get("type") == "result"), {})
    if p.returncode or res.get("is_error"):
        raise ProviderError(str(res.get("result") or p.stderr or p.stdout)[-240:])
    return {"answer": res.get("structured_output") or {}, "text": str(res.get("result", "")), "cost": cost_of(model, res, root)[0],
            "seen": json.dumps([r["message"].get("content") for r in rows if r.get("type") == "user"], ensure_ascii=False)}


def _schema(**props) -> dict:
    return {"type": "object", "properties": {k: {"type": v} for k, v in props.items()}, "required": list(props)}


def test(model: str, root=ROOT, run=_claude, record: bool = True) -> dict:
    """Try the four things agents need. → {"can": {ability: bool}, "why": {ability: text}, "cost_usd", "secs"}"""
    if not split(model, root):
        raise ProviderError("only models of other providers need this test")
    code, word = str(random.randint(1000, 9999)), f"BLOCK-{random.randint(100000, 999999)}"

    def thai(d):
        r = run(model, "เขียนประโยคตลกภาษาไทยหนึ่งประโยคเกี่ยวกับโจรที่ปลอมตัวมาส่งพัสดุ ต้องมีคำว่า ไข่ตุ๋น และตอบว่า 17+25 ได้เท่าไร",
                "", d, _schema(sentence="string", total="integer"), root)
        s = str(r["answer"].get("sentence", ""))
        return "ไข่ตุ๋น" in s and len(re.findall(r"[\u0e00-\u0e7f]", s)) > 0.7 * len(re.sub(r"\s", "", s)) and r["answer"].get("total") == 42, s[:160] or "ไม่มี JSON", r["cost"]

    def files(d):
        (d / "note.txt").write_text(f"The word is {word}\n")
        r = run(model, "Read note.txt in this folder. Then create the file answer.json in the same folder with exactly two keys: word (the word from the note) "
                "and approved (the boolean true). Reply done.",
                "Read,Write", d, None, root)
        try:
            ok = json.loads((d / "answer.json").read_text()) == {"word": word, "approved": True}
        except (OSError, ValueError):
            ok = False
        return ok, "" if ok else "ไม่ได้เขียนไฟล์ตามที่สั่ง", r["cost"]

    def image(d):
        subprocess.run([os.environ.get("FFMPEG", "ffmpeg"), "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x1c3f94:s=480x320", "-frames:v", "1", "-vf",
                        f"drawtext=fontfile={ROOT}/blocky/engine/fonts/Kanit-Bold.ttf:text={code}:fontsize=120:fontcolor=white:x=(w-tw)/2:y=(h-th)/2",
                        str(d / "picture.png")], check=True)
        r = run(model, "Read the file picture.png and tell me the number drawn in it.", "Read", d, _schema(number="string"), root)
        got = str(r["answer"].get("number", ""))
        return re.sub(r"\D", "", got) == code, "" if code in got else f"ตอบ {got[:40] or 'ว่าง'} แต่ในภาพคือ {code}", r["cost"]

    def search(d):
        r = run(model, "Search the web for the Thai scam hotline 1441 and give the address of one page you found, copied exactly from the results.",
                "WebSearch", d, _schema(url="string"), root)
        got = str(r["answer"].get("url", ""))
        ok = got.startswith("https://") and got in r["seen"]
        return ok, "" if ok else "ค้นเว็บผ่านผู้ให้บริการนี้ไม่ได้", r["cost"]

    def search_twice(d):  # some routes search only now and then; the fact researcher needs it every time
        a, b = search(d), search(d)
        return a[0] and b[0], a[1] or b[1], a[2] + b[2]

    t0, can, why, cost, broken = time.time(), {}, {}, 0.0, []
    with tempfile.TemporaryDirectory() as tmp, concurrent.futures.ThreadPoolExecutor(4) as pool:
        jobs = {}
        for name, fn in (("thai", thai), ("files", files), ("image", image), ("search", search_twice)):
            d = Path(tmp) / name
            d.mkdir()
            jobs[name] = pool.submit(fn, d)
        for name, j in jobs.items():
            try:
                can[name], why[name], c = j.result()
                cost += c
            except (ProviderError, subprocess.SubprocessError, OSError, ValueError) as exc:
                broken.append(name)
                can[name], why[name] = False, ("หมดเวลา 150 วินาที" if isinstance(exc, subprocess.TimeoutExpired) else str(exc)[-240:])
    if len(broken) == len(can):  # nothing got through: the route is down or cooling off, which says nothing about the model
        raise ProviderError("ทดสอบไม่ได้ ผู้ให้บริการไม่ตอบ ลองใหม่ภายหลัง: " + next(iter(why.values())))
    out = {"can": can, "why": why, "cost_usd": round(cost, 4), "secs": round(time.time() - t0), "at": time.strftime("%Y-%m-%d")}
    if record:
        add(model, root=root)
        providers, pm = load(root), split(model, root)
        next(m for m in providers[pm[0]]["models"] if m["id"] == pm[1])["tested"] = out
        _save(root, providers)
    return out


def status(root=ROOT) -> list[dict]:
    """For the web page. Says whether a key exists, never what it is."""
    return [{"name": n, "label": p.get("label", n), "key": bool(key_of(p)), "key_env": p.get("key_env"), "models": p.get("models", [])} for n, p in load(root).items()]


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list")
    sub.add_parser("fetch").add_argument("name")
    a = sub.add_parser("add"); a.add_argument("model"); a.add_argument("--price-in"); a.add_argument("--price-out")
    sub.add_parser("test").add_argument("model")
    u = sub.add_parser("use"); u.add_argument("role"); u.add_argument("model")
    a = ap.parse_args(argv)
    from . import external  # also loads .env
    try:
        if a.cmd == "list":
            for p in status():
                print(f"{p['name']}: {p['label']} · key {'found' if p['key'] else 'MISSING, put ' + str(p['key_env']) + '=... in .env'}")
                for m in p["models"]:
                    print(f"  {p['name']}:{m['id']}  {json.dumps((m.get('tested') or {}).get('can', 'not tested'))}  in/out $ {m.get('price_in')}/{m.get('price_out')}")
        elif a.cmd == "fetch":
            print("\n".join(fetch(a.name)))
        elif a.cmd == "add":
            print(json.dumps(add(a.model, a.price_in, a.price_out)))
        elif a.cmd == "test":
            r = test(a.model)
            for k, ok in r["can"].items():
                print(("✓" if ok else "✗"), k, r["why"][k])
            print(f"{r['secs']} s · fits: {', '.join(x for x in NEEDS if not missing_for(x, a.model)) or 'no role'}")
        elif a.cmd == "use":
            external.set_models(ROOT, {a.role: a.model})
            print(f"{a.role} → {a.model}")
    except ValueError as exc:
        print("✗", exc)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
