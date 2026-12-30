"""Builds timeline.json: the single source of truth for picture AND sound.

Everything the engine draws and the mixer plays is placed here in seconds, so audio and video
cannot drift: the renderer only ever asks "what does frame t look like" from this file.
"""
from __future__ import annotations

import re
from functools import lru_cache
from pathlib import Path

WORDS = Path(__file__).resolve().parent.parent / "thai_words.txt"  # words newmm splits wrongly
HUSS_GAP = 0.36          # seconds between breaths in a "huss huss huss" burst
GAP_SAME_BEAT = 0.14
GAP_NEW_BEAT = 0.32
LEAD_IN = 0.2
END_CARD = 2.6
DRIBBLE_PERIOD = {"dribble": 0.5, "dribble_tired": 0.72}
BG_HUSS_PERIOD = 0.6     # 100 BPM: one breath per beat while the town dances


def own_words() -> frozenset[str]:
    lines = WORDS.read_text(encoding="utf-8").splitlines() if WORDS.exists() else []
    return frozenset(w.strip() for w in lines if w.strip() and not w.startswith("#"))


@lru_cache(maxsize=8)
def _trie(extra: frozenset[str]):
    from pythainlp.corpus.common import thai_words
    from pythainlp.util import dict_trie
    return dict_trie(set(thai_words()) | extra)


def split_words(text: str, names: frozenset[str] = frozenset()) -> list[str]:
    """Subtitles only break between these words, so a wrong split shows up as a broken word on screen."""
    try:
        from pythainlp.tokenize import word_tokenize
        toks = word_tokenize(text, engine="newmm", keep_whitespace=True, custom_dict=_trie(own_words() | names))
    except ImportError:  # fallback: split on spaces only
        toks = re.split(r"(\s+)", text)
    return [t for t in toks if t != ""]


def karaoke(text: str, start: float, end: float, names: frozenset[str] = frozenset()) -> list[dict]:
    """Word timings spread by character weight (TTS gives no word marks for every engine)."""
    toks = split_words(text, names)
    weight = [0.35 if t.isspace() else max(1.0, len(re.sub(r"[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]", "", t)))
              for t in toks]
    total = sum(weight) or 1.0
    t, out = start, []
    for tok, w in zip(toks, weight):
        d = (end - start) * w / total
        out.append({"w": tok, "s": round(t, 3), "e": round(t + d, 3)})
        t += d
    return out


def build(script: dict, shots: dict, durations: dict[str, float], channel: dict | None = None) -> dict:
    channel = channel or {}
    names = frozenset(c["name"] for c in channel.get("cast", {}).values() if c.get("name"))
    signature = channel.get("signature") or {"word": "ฮึส!", "sound": "huss"}
    lines = script["lines"]
    by_line = {s["line"]: s for s in shots["shots"]}
    missing = [l["id"] for l in lines if l["id"] not in by_line]
    if missing:
        raise ValueError(f"shots.json has no shot for lines: {missing}")
    t = LEAD_IN
    placed, huss = [], []
    prev_beat = None
    for line in lines:
        if prev_beat is not None:
            t += GAP_NEW_BEAT if line["beat"] != prev_beat else GAP_SAME_BEAT
        start = t
        end = start + durations[line["id"]]
        t = end
        burst = []
        for k in range(int(line.get("sig", line.get("huss", 0)))):  # the channel's signature sound
            ht = round(end + 0.12 + k * HUSS_GAP, 3)
            burst.append(ht)
            huss.append({"t": ht, "kind": "main", "line": line["id"]})
        if burst:
            t = burst[-1] + 0.18
        placed.append({"id": line["id"], "beat": line["beat"], "text": line["text"],
                       "on_screen": line.get("on_screen", ""), "start": round(start, 3), "end": round(end, 3),
                       "words": karaoke(line["text"], start, end, names), "huss": burst,
                       **({"voice": line["voice"]} if line.get("voice") else {})})
        prev_beat = line["beat"]
    end_card = round(t + 0.4, 3)
    duration = round(end_card + END_CARD, 3)

    out_shots = []
    for i, line in enumerate(placed):
        s0 = 0.0 if i == 0 else line["start"] - 0.06
        s1 = placed[i + 1]["start"] - 0.06 if i + 1 < len(placed) else end_card
        shot = dict(by_line[line["id"]])
        shot.update({"start": round(s0, 3), "end": round(s1, 3), "speech_end": line["end"]})
        out_shots.append(shot)

    bounces, bg = [], []
    main_times = [h["t"] for h in huss]
    # one global beat grid for the "town dances to your breathing" part: bg breaths and remix share it
    first_bg = next((s for s in out_shots if s.get("world", {}).get("huss_bg")), None)
    beat_anchor = round(first_bg["start"] + 0.15, 3) if first_bg else 0.0
    for shot in out_shots:
        ch1 = next((c for c in shot.get("cast", []) if c["id"] == "ch1"), None)
        if ch1 and ch1.get("act") in DRIBBLE_PERIOD:
            p = DRIBBLE_PERIOD[ch1["act"]]
            k = shot["start"] + p / 2
            while k < shot["end"] - 0.05:
                bounces.append({"t": round(k, 3), "act": ch1["act"]})
                k += p
        if shot.get("world", {}).get("huss_bg"):
            n = max(0, -int(-(shot["start"] - beat_anchor) // BG_HUSS_PERIOD))
            k = beat_anchor + n * BG_HUSS_PERIOD
            while k < shot["end"] - 0.1:
                if all(abs(k - m) > 0.25 for m in main_times):
                    bg.append({"t": round(k, 3), "kind": "speaker"})
                k += BG_HUSS_PERIOD

    music = []
    for shot in out_shots:
        cue = shot.get("world", {}).get("music", "silence")
        if music and music[-1]["cue"] == cue:
            music[-1]["end"] = shot["end"]
        else:
            music.append({"cue": cue, "start": shot["start"], "end": shot["end"]})
    music.append({"cue": "endcard", "start": end_card, "end": duration})

    return {"series": script["series"], "episode": script["episode"], "title": script["title"],
            "fps": 30, "width": 1080, "height": 1920, "duration": duration, "end_card": end_card,
            "beat_anchor": beat_anchor, "beat": BG_HUSS_PERIOD,
            "lines": placed, "shots": out_shots, "huss": sorted(huss + bg, key=lambda h: h["t"]),
            "bounces": bounces, "music": music, "signature": signature,
            "end": {"next": script.get("end_next") or ("เรื่องจริงแบบนี้ ยังมีอีก" if channel.get("standalone") else f"EP.{script['episode'] + 1} เร็ว ๆ นี้"),
                    "tease": script.get("end_tease") or lines[-1].get("on_screen") or ""},
            **({"cover_line": shots["cover"]["line"], "cover": shots["cover"]} if shots.get("cover") else {})}
