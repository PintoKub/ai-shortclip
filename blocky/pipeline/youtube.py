"""YouTube for the loop: upload private + scheduled, then read back what viewers did.

Reuses the sign-in, vault and resumable upload of shortclip.publish. No database: the loop keeps the video id
in its own state file. Statistics are always read for the same first days after publishing, so an old and a
new video can be compared fairly.
"""
from __future__ import annotations

import datetime as dt
import subprocess
from pathlib import Path

from shortclip.publish import Accounts, Poster, PublishError, _json, clean_options, url

WINDOW_DAYS = 4   # publishing day + 3
LAG_DAYS = 3      # YouTube Analytics fills in late
METRICS = "views,likes,comments,shares,subscribersGained,averageViewDuration,averageViewPercentage"


class LoopPoster(Poster):
    """Poster without the `posts` table; every state change goes to `save(dict)`."""

    def __init__(self, root: Path, accounts: Accounts, save):
        super().__init__(root, None, accounts)
        self._save = save

    def _set(self, post_id, **kw):
        row = {k: v for k, v in kw.items() if k in ("status", "remote_id", "url", "error")}
        if "session" in str(kw.get("response_json", "")) and "remote_id" not in kw:
            row["sending"] = True  # YouTube opened an upload: from here on a blind retry could make a second copy
        self._save(row)

    def upload(self, video: Path, options: dict) -> None:
        o = clean_options("youtube", options)
        if options.get("publish_at"):
            o["publish_at"] = options["publish_at"]
        self._youtube(0, video, o)


def set_cover(root: Path, acc: Accounts, video_id: str, cover: Path) -> str:
    """→ "set", a reason why not, or "" while YouTube is still processing the video (a cover sent now may be ignored)."""
    if not cover.exists():
        return "no cover file"
    r = _json(acc.http.get(url("yt_api") + "/videos", params={"part": "processingDetails", "id": video_id},
                           headers=acc._auth("youtube"), timeout=30), "YouTube processing")
    state = ((r.get("items") or [{}])[0].get("processingDetails") or {}).get("processingStatus")
    if state == "processing":
        return ""
    jpg = cover.with_name("cover_youtube.jpg")
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(cover), "-q:v", "3", str(jpg)], check=True)
    got = Poster(root, None, acc)._youtube_thumb(video_id, {"file": str(jpg.resolve().relative_to(Path(root).resolve())), "frame_ms": 0})
    if got.startswith("error"):
        raise PublishError(got)  # network: the loop tries again
    return got


def iso(t: float) -> str:
    return dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def video_status(acc: Accounts, video_id: str) -> dict | None:
    """{privacy, publish_at, upload} or None if YouTube does not know the video."""
    r = _json(acc.http.get(url("yt_api") + "/videos", params={"part": "status", "id": video_id},
                           headers=acc._auth("youtube"), timeout=30), "YouTube status")
    if not r.get("items"):
        return None
    st = r["items"][0].get("status", {})
    return {"privacy": st.get("privacyStatus"), "publish_at": st.get("publishAt"), "upload": st.get("uploadStatus"),
            "why": st.get("rejectionReason") or st.get("failureReason")}


def _report(acc: Accounts, day0: dt.date, **params) -> dict:
    q = {"ids": "channel==MINE", "startDate": day0.isoformat(),
         "endDate": (day0 + dt.timedelta(days=WINDOW_DAYS - 1)).isoformat(), **params}
    r = acc.http.get(url("yt_analytics"), params=q, headers=acc._auth("youtube"), timeout=60)
    if r.status_code == 403 and "insufficient" in r.text.lower():
        raise PublishError("ยังไม่ได้ให้สิทธิ์อ่านสถิติ YouTube: ไปแท็บบัญชีโพสต์ กดเชื่อม YouTube ใหม่ แล้วติ๊กทุกช่อง")
    return _json(r, "YouTube Analytics")


def fetch_stats(acc: Accounts, video_id: str, published: float) -> tuple[dict, list] | None:
    """→ (totals, retention curve [[position, watch ratio], …]) or None while YouTube has no data yet."""
    day0 = dt.datetime.fromtimestamp(published, dt.timezone(dt.timedelta(hours=-8))).date()  # Analytics days are Pacific time
    flt = f"video=={video_id}"
    try:
        r = _report(acc, day0, metrics=METRICS + ",engagedViews", filters=flt)
    except PublishError as exc:
        if "HTTP 400" not in str(exc):
            raise
        r = _report(acc, day0, metrics=METRICS, filters=flt)
    if not r.get("rows"):
        return None
    totals = dict(zip([h["name"] for h in r["columnHeaders"]], r["rows"][0]))
    c = _report(acc, day0, metrics="audienceWatchRatio", dimensions="elapsedVideoTimeRatio", filters=flt)
    return totals, sorted([float(a), float(b)] for a, b in c.get("rows") or [])


def channel(acc: Accounts) -> dict:
    """{id, name} of the channel this login really posts to, asked from YouTube, not from our notes."""
    r = _json(acc.http.get(url("yt_api") + "/channels", params={"part": "snippet", "mine": "true"},
                           headers=acc._auth("youtube"), timeout=30), "YouTube channel")
    if not r.get("items"):
        raise PublishError("บัญชี Google นี้ยังไม่มีช่อง YouTube")
    return {"id": r["items"][0]["id"], "name": r["items"][0]["snippet"]["title"]}


def can_read_stats(acc: Accounts) -> bool:
    return "yt-analytics.readonly" in str((acc.vault.load("youtube").get("token") or {}).get("scope") or "")
