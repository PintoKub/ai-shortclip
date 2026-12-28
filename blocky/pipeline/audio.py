"""Original sound, all synthesised here from numbers: huss breaths, ball bounces, music cues, mix.

Nothing is sampled from the meme clip or any game, so the channel owns every sound it posts.
Deterministic: same timeline -> same WAV, bit for bit.
"""
from __future__ import annotations

import os
import subprocess
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, sosfilt

SR = 48000
FFMPEG = os.environ.get("FFMPEG", "ffmpeg")


# ---------- primitives ----------
def _n(sec):
    return int(round(sec * SR))


def _t(sec):
    return np.arange(_n(sec)) / SR


def _bp(x, lo, hi, order=2):
    return sosfilt(butter(order, [lo, hi], btype="band", fs=SR, output="sos"), x)


def _lp(x, f, order=2):
    return sosfilt(butter(order, f, btype="low", fs=SR, output="sos"), x)


def _hp(x, f, order=2):
    return sosfilt(butter(order, f, btype="high", fs=SR, output="sos"), x)


def _env(n, attack, decay_tau):
    t = np.arange(n) / SR
    a = np.clip(t / max(attack, 1e-4), 0, 1)
    return a * np.exp(-np.maximum(t - attack, 0) / decay_tau)


def _place(buf, sig, at, gain=1.0):
    i = _n(at)
    if i >= len(buf) or i + len(sig) <= 0:
        return
    j = min(len(buf), i + len(sig))
    s0 = max(0, -i)
    buf[max(i, 0):j] += sig[s0:s0 + (j - max(i, 0))] * gain


def _rng(seed):
    return np.random.default_rng(seed)


# ---------- sound effects ----------
def huss_sample(seed: int, kind: str = "main") -> np.ndarray:
    """One 'ฮึส': a sharp voiced exhale ('hʉ') that closes into an 's' hiss."""
    r = _rng(seed)
    dur = 0.34
    n = _n(dur)
    noise = r.standard_normal(n)
    breath = _bp(noise, 700 + r.uniform(-80, 80), 2600) * _env(n, 0.012, 0.06)
    hiss_env = np.zeros(n)
    hs, he = _n(0.07), _n(0.22)
    hiss_env[hs:he] = np.hanning(he - hs) ** 0.8
    hiss = _bp(r.standard_normal(n), 4200, 9500) * hiss_env * 0.55
    f0 = 135 * r.uniform(0.95, 1.06)
    tt = _t(dur)
    voice = (np.sin(2 * np.pi * f0 * tt) + 0.5 * np.sin(4 * np.pi * f0 * tt) + 0.25 * np.sin(6 * np.pi * f0 * tt))
    voice *= _env(n, 0.01, 0.045) * 0.35
    s = breath * 1.2 + hiss + voice
    if kind == "speaker":  # through the town's PA: band-limited, with a slap echo off the buildings
        s = _bp(s, 350, 3800, order=3) * 1.6
        echo = np.zeros(n + _n(0.36))
        echo[:n] += s
        echo[_n(0.13):_n(0.13) + n] += s * 0.35
        echo[_n(0.26):_n(0.26) + n] += s * 0.12
        s = echo
    return s / (np.max(np.abs(s)) + 1e-9) * 0.9


def bounce_sample(seed: int, tired=False) -> np.ndarray:
    r = _rng(seed)
    n = _n(0.25)
    tt = _t(0.25)
    f = 95 * np.exp(-tt * 9) + 48
    thump = np.sin(2 * np.pi * np.cumsum(f) / SR) * _env(n, 0.002, 0.07 if not tired else 0.05)
    slap = _bp(r.standard_normal(n), 1500, 5000) * _env(n, 0.0005, 0.008) * 0.5
    return (thump + slap) * (0.75 if tired else 0.9)


def whoosh(dur=0.5, seed=1, lo=300, hi=3000):
    n = _n(dur)
    s = _bp(_rng(seed).standard_normal(n), lo, hi) * np.sin(np.linspace(0, np.pi, n)) ** 2
    return s / (np.max(np.abs(s)) + 1e-9) * 0.5


def power_down(dur=0.9):
    tt = _t(dur)
    f = 220 * np.exp(-tt * 4) + 18
    s = np.sign(np.sin(2 * np.pi * np.cumsum(f) / SR)) * 0.3 * np.exp(-tt * 2.2)
    return _lp(s, 1800) + whoosh(dur, 7, 80, 600) * 0.6


def ding(seed=2):
    tt = _t(1.2)
    s = sum(np.sin(2 * np.pi * f * tt) * a for f, a in [(1760, 1), (2637, 0.5), (3520, 0.25)])
    return s * np.exp(-tt * 4.5) * 0.35


def ting(seed=0):
    """Phone notification, two bright notes: the scam channel's signature."""
    out = np.zeros(_n(0.6))
    for at, f in ((0, 1318.5), (0.085, 1975.5)):
        tt = _t(0.5)
        _place(out, (np.sin(2 * np.pi * f * tt) + 0.35 * np.sin(4 * np.pi * f * tt)) * np.exp(-tt * 9), at, 0.5)
    return out


def ring(dur, seed=0):
    tt = _t(dur)
    s = np.sin(2 * np.pi * np.where((tt * 22) % 1 < 0.5, 880, 1108.7) * tt)
    return _lp(s * ((tt % 1.1) < 0.7), 4200) * 0.28


def coins(seed=8):
    r, out = _rng(seed), np.zeros(_n(1.6))
    for k in range(11):
        tt = _t(0.3)
        _place(out, np.sin(2 * np.pi * r.uniform(2300, 4300) * tt) * np.exp(-tt * 20), k * 0.105 + r.uniform(0, 0.03), 0.3)
    return out


def siren(dur):
    tt = _t(dur)
    f = 640 + 190 * np.sign(np.sin(2 * np.pi * 1.6 * tt))
    return _lp(np.sin(2 * np.pi * np.cumsum(f) / SR), 2500) * np.minimum(1, np.minimum(tt / 0.15, (dur - tt) / 0.3)) * 0.22


def wind(dur, seed=3):
    n = _n(dur)
    tt = _t(dur)
    s = _lp(_rng(seed).standard_normal(n), 500) * (0.6 + 0.4 * np.sin(2 * np.pi * 0.23 * tt))
    fade = np.minimum(1, np.minimum(tt / 0.5, (dur - tt) / 0.5))
    return s * fade * 0.5


# ---------- music ----------
def _kick():
    tt = _t(0.4)
    f = 150 * np.exp(-tt * 28) + 45
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-tt * 7)


def _clap(seed=4):
    n = _n(0.25)
    s = _bp(_rng(seed).standard_normal(n), 900, 4000) * _env(n, 0.001, 0.05)
    return s * 0.8


def _hat(seed=5):
    n = _n(0.06)
    return _hp(_rng(seed).standard_normal(n), 7000) * _env(n, 0.0005, 0.012) * 0.35


def _note(freq, dur, wave="tri", decay=None):
    tt = _t(dur)
    ph = 2 * np.pi * freq * tt
    if wave == "tri":
        s = 2 / np.pi * np.arcsin(np.sin(ph))
    elif wave == "saw":
        s = 2 * ((freq * tt) % 1) - 1
    elif wave == "sq":
        s = np.sign(np.sin(ph)) * 0.6
    else:
        s = np.sin(ph)
    env = np.minimum(1, tt / 0.01) * (np.exp(-tt / decay) if decay else np.minimum(1, (dur - tt) / 0.05))
    return s * env


MIDI = lambda m: 440.0 * 2 ** ((m - 69) / 12)
CHORDS = [[57, 60, 64, 67], [53, 57, 60, 64], [48, 52, 55, 59], [55, 59, 62, 65]]  # Am7 Fmaj7 Cmaj7 G7
BASS = [45, 41, 36, 43]


def _party_bar(buf, t0, beat, bar, full=True):
    """One 4-beat bar of the town party track."""
    for b in range(4):
        _place(buf, _kick(), t0 + b * beat, 0.9)
        if b in (1, 3):
            _place(buf, _clap(bar * 4 + b), t0 + b * beat, 0.55)
        for h in (0.5,):
            _place(buf, _hat(bar * 8 + b), t0 + (b + h) * beat, 0.6)
    root = BASS[bar % 4]
    for e in range(8):
        if e % 2 == 1 or full:
            _place(buf, _note(MIDI(root + (12 if e % 4 == 3 else 0)), beat * 0.45, "saw", 0.12),
                   t0 + e * beat / 2, 0.22)
    for m in CHORDS[bar % 4]:
        _place(buf, _note(MIDI(m + 12), beat * 0.3, "sq", 0.08), t0 + 1.5 * beat, 0.05)
        _place(buf, _note(MIDI(m + 12), beat * 0.3, "sq", 0.08), t0 + 3.5 * beat, 0.05)


def _pluck_tune(part, dur, beat, cue):
    """bounce: sunny major comedy tune. sneaky: tiptoe minor bass with plucks. Both start on the bar."""
    e8 = beat / 2
    if cue == "bounce":
        chords = [(60, 64, 67), (57, 60, 64), (65, 69, 72), (67, 71, 74)]
        tune = [76, None, 79, 76, None, 74, 72, None, 72, None, 76, 72, 69, None, 72, 74]
        for i in range(int(dur / e8) + 1):
            c = chords[(i // 8) % 4]
            if i % 4 == 0:
                _place(part, _note(MIDI(c[0] - 24), beat * 0.9, "tri", 0.22), i * e8, 0.55)
            if i % 4 == 2:
                for m in c:
                    _place(part, _note(MIDI(m), 0.22, "tri", 0.07), i * e8, 0.2)
                _place(part, _clap(i), i * e8, 0.22)
            if tune[i % 16]:
                _place(part, _note(MIDI(tune[i % 16]), 0.3, "tri", 0.1), i * e8, 0.3)
            _place(part, _hat(i), i * e8, 0.35)
    else:
        bass = [45, None, 48, None, 51, None, 50, 48, 45, None, 44, None, 45, None, None, None]
        for i in range(int(dur / e8) + 1):
            m = bass[i % 16]
            if m:
                _place(part, _note(MIDI(m), 0.28, "tri", 0.09), i * e8, 0.75)
                _place(part, _note(MIDI(m + 24), 0.16, "sq", 0.04), i * e8 + 0.01, 0.12)
            if i % 4 == 2:
                _place(part, _hat(i), i * e8, 0.6)
            if i % 16 == 13:
                _place(part, _note(MIDI(75), 0.4, "tri", 0.12), i * e8, 0.2)


def music_track(tl: dict) -> np.ndarray:
    dur = tl["duration"]
    out = np.zeros(_n(dur) + SR)
    beat = tl.get("beat", 0.6)
    anchor = tl.get("beat_anchor", 0.0)
    off_at = None
    for sh in tl["shots"]:
        w = sh.get("world", {})
        if "plaza_off_at" in w:
            off_at = sh["start"] + (sh["speech_end"] - sh["start"]) * float(w["plaza_off_at"])
    for sec in tl["music"]:
        cue, s0, s1 = sec["cue"], sec["start"], sec["end"]
        part = np.zeros(_n(s1 - s0) + SR * 2)
        if cue in ("intro", "chill", "cut"):
            # the party is far away: the town's track, heavily muffled, while you train alone
            end = (off_at - s0) if (cue == "cut" and off_at) else (s1 - s0)
            bars = int(end / (4 * beat)) + 2
            for bar in range(bars):
                _party_bar(part, bar * 4 * beat, beat, bar, full=False)
            part = _lp(part, 700 if cue != "intro" else 900) * 0.9
            for c in range(int((s1 - s0) / (8 * beat)) + 1):  # lonely pad on top
                for m in CHORDS[c % 4][:3]:
                    _place(part, _note(MIDI(m - 12), 8 * beat, "sin"), c * 8 * beat, 0.05)
            cut = _n(end)
            part[cut:] = 0
            if cue == "cut" and off_at:
                _place(part, power_down(), end, 0.8)
        elif cue == "remix":
            # the town remixes you: full beat on the same grid as the speaker breaths
            first = anchor + np.ceil((s0 - anchor) / beat) * beat - s0 if anchor else 0.0
            bar = 0
            t = first
            while t < (s1 - s0):
                _party_bar(part, t, beat, bar, full=True)
                bar += 1
                t += 4 * beat
            if first > 0.02:
                _place(part, whoosh(first + 0.1, 11, 200, 4000), 0, 0.5)
        elif cue == "sting":
            tt = _t(2.2)
            boom = np.sin(2 * np.pi * (55 * np.exp(-tt * 1.5) + 30) * tt) * np.exp(-tt * 1.6)
            stab = sum(_note(MIDI(m), 2.2, "saw", 0.6) for m in (60, 61, 66, 67)) * 0.12
            _place(part, boom * 0.9 + _lp(stab, 3000), 0.0)
            _place(part, ding(), 0.25, 0.8)
        elif cue == "tension":
            e = 0
            while e * beat / 2 < (s1 - s0):
                _place(part, _note(MIDI(33 + (1 if e % 8 >= 6 else 0)), beat * 0.4, "saw", 0.1), e * beat / 2, 0.3)
                if e % 2 == 0:
                    _place(part, _hat(e), e * beat / 2, 0.8)
                e += 1
            part = _lp(part, 2200)
        elif cue in ("bounce", "sneaky"):
            _pluck_tune(part, s1 - s0, beat, cue)
        elif cue == "cliff":
            L = s1 - s0
            tt = _t(L)
            drone = (_note(MIDI(45), L, "saw") + _note(MIDI(52) * (1 + tt / L * 0.06), L, "saw")) * 0.08
            part[:len(drone)] += _lp(drone * np.minimum(1, tt / 1.5), 1500)
            hb = 0.0
            while hb < L:
                _place(part, _kick() * 0.6, hb)
                _place(part, _kick() * 0.4, hb + 0.22)
                hb += 0.85
        elif cue == "endcard":
            if tl.get("signature", {}).get("sound", "huss") == "huss":
                for bar in range(2):
                    _party_bar(part, bar * 4 * beat, beat, bar, full=True)
                for k in range(8):
                    _place(part, huss_sample(900 + k, "speaker"), 0.02 + k * beat, 0.5)
            else:
                _pluck_tune(part, s1 - s0, beat, "bounce")
                _place(part, ting(), 0.05, 0.7)
            L = s1 - s0
            tt = np.arange(len(part)) / SR
            part *= np.clip((L - tt) / 0.6, 0, 1)
        _place(out, part, s0)
    return out[:_n(dur)]


def sfx_track(tl: dict) -> np.ndarray:
    dur = tl["duration"]
    out = np.zeros(_n(dur) + SR)
    own = tl.get("signature", {}).get("sound", "huss")
    for i, h in enumerate(tl["huss"]):
        if own == "ting":
            _place(out, ting(), h["t"] - 0.01, 0.9)
        elif h["kind"] == "main":
            _place(out, huss_sample(100 + i, "main"), h["t"] - 0.01, 0.95)
        else:
            _place(out, huss_sample(500 + i, "speaker"), h["t"] - 0.01, 0.75)
    for i, b in enumerate(tl["bounces"]):
        _place(out, bounce_sample(300 + i, b["act"] == "dribble_tired"), b["t"], 0.55)
    for sh in tl["shots"]:
        fx, w = sh.get("fx", []), sh.get("world", {})
        if "invites" in fx:
            for k in range(3):
                _place(out, whoosh(0.45, 20 + k, 900, 5000), sh["start"] + 0.25 + k * 0.45, 0.45)
        length = sh["end"] - sh["start"]
        if "ring" in fx:
            _place(out, ring(length), sh["start"], 0.5)
        if "money_fly" in fx:
            _place(out, coins(), sh["start"] + 0.15, 0.7)
        if "siren" in fx:
            _place(out, siren(length), sh["start"], 0.6)
        if "hat_glint" in fx or "hat_circle" in fx:
            _place(out, ding(), sh["start"] + 0.35, 0.6)
        if sh.get("text_style") == "flag":
            _place(out, ding(3), sh["start"] + 0.12, 0.6)
        if "mic_glint" in fx:
            _place(out, ding(), sh["start"] + 0.9, 0.7)
        if "cable" in fx and sh["line"] == "l16":
            _place(out, whoosh(1.4, 30, 200, 1500), sh["start"] + 0.2, 0.5)
        if w.get("wind"):
            _place(out, wind(sh["end"] - sh["start"] + 0.6), sh["start"], 0.9)
        if sh.get("text_style") in ("alert", "title"):
            _place(out, whoosh(0.3, 40, 1200, 7000), sh["start"] + 0.05, 0.35)
    return out[:_n(dur)]


def voice_track(tl: dict, wavs: dict[str, Path]) -> np.ndarray:
    out = np.zeros(_n(tl["duration"]) + SR)
    for line in tl["lines"]:
        sr, x = wavfile.read(wavs[line["id"]])
        x = x.astype(np.float64)
        if x.ndim > 1:
            x = x.mean(axis=1)
        x /= 32768.0 if np.max(np.abs(x)) > 2 else 1.0
        if sr != SR:
            raise ValueError(f"{wavs[line['id']]} is {sr} Hz, expected {SR}")
        _place(out, x, line["start"], 1.0)
    return out[:_n(tl["duration"])]


def mix(tl: dict, wavs: dict[str, Path], out_wav: Path) -> dict:
    v, s, m = voice_track(tl, wavs), sfx_track(tl), music_track(tl)
    # duck music under narration (smoothed 120 ms envelope)
    talk = np.zeros_like(v)
    for line in tl["lines"]:
        talk[_n(line["start"] - 0.08):_n(line["end"] + 0.1)] = 1
    k = _n(0.12)
    talk = np.convolve(talk, np.ones(k) / k, mode="same")
    duck = 1 - 0.55 * talk
    full = v * 1.0 + s * 0.6 + m * 0.42 * duck
    full /= max(1e-9, np.max(np.abs(full))) / 0.89
    stereo = np.stack([full, full], axis=1)
    raw = out_wav.with_suffix(".raw.wav")
    wavfile.write(raw, SR, (stereo * 32767).astype(np.int16))
    # broadcast-style loudness for shorts: -14 LUFS, true peak -1.5 dB
    subprocess.run([FFMPEG, "-y", "-v", "error", "-i", str(raw), "-af", "loudnorm=I=-14:TP=-1.5:LRA=11",
                    "-ar", str(SR), str(out_wav)], check=True)
    raw.unlink(missing_ok=True)
    return {"voice_peak": float(np.max(np.abs(v))), "samples": len(full)}
