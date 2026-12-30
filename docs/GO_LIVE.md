# Put this version on the server (instructions for Claude running on that server)

Goal: the blocky channel loop (`/flow`) runs on the machine that already serves the live ShortClip dashboard, using the
YouTube login that is saved there. The live site keeps working the whole time.

## Rules
- Look first, change later. Never delete or overwrite the live folder's `projects/`, `plans/`, `db/`, `secrets/`, `.env` or `.dashboard_pass`.
- Never print a secret: no `cat` of `secrets/`, `.env` or `.dashboard_pass`. Check only that the files exist.
- Ask the owner before each of these: installing system packages with `sudo`, restarting or replacing the live site,
  starting the loop (about $2 of Claude per episode), anything on YouTube.
- Do not run `pkill` by name. Stop only the service you mean to stop.

## 1. Find out what is live
- Which process serves it: `ps -eo pid,args | grep '[d]ashboard/server.py'`, then `readlink /proc/PID/cwd` and `readlink /proc/PID/exe`, `cat /proc/PID/cgroup`.
- How it starts: `systemctl --user list-units --type=service`, `systemctl list-units --type=service`, `docker ps`, `crontab -l`.
- How the public name reaches it: usually a `cloudflared` service pointing at a port.
- In the live folder: is it a git clone of this repo? `git remote -v`, `git status --short`, `git log -1`.
- Is `secrets/publish/youtube.json` there?
- Room: `nproc`, `free -g`, `df -h`. The voices need about 8 GB of disk (13 GB with an NVIDIA card) and 6 GB of free memory.

Tell the owner in a few lines what you found, and which of these two ways fits:

**A. The live folder is a clean clone of this repo.** Note the current commit for the way back, `git fetch origin BRANCH`, and switch to it there.
**B. Anything else** (another repo, local changes, Docker image). Clone this repo into a new folder next to it and leave the live one alone.
Give it its own free port. Its YouTube login depends on the channel it posts to:
- the same channel as the old site: `SHORTCLIP_SECRETS=/LIVE/secrets/publish`, so both share one login;
- another channel: leave `SHORTCLIP_SECRETS` unset, so it keeps its own login in its own `secrets/publish/`. The Google app can be shared:
  give the new copy the same `app` (best as `client_secret_file`), never the old `token` or `account`.

BRANCH is `claude/wizardly-pasteur-qchpga` until it is merged into `main`.

## 2. Install (in the folder that will run it)
```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
(cd blocky/engine && npm ci --omit=dev)
.venv/bin/python blocky/pipeline/voices.py setup
```
Way A: use the Python the live dashboard already uses instead of a new `.venv`.
Also needed: Python 3.11+, Node 22+, `ffmpeg`, `claude` (logged in, or a key in `.env`), and Playwright for Node with its Chromium
(`npm i -g playwright@1.63 && npx playwright install --with-deps chromium`, with `NODE_PATH="$(npm root -g)"` in the service's environment).
A processor without AVX2 (before about 2013) works, but needs more than a minute per second of speech, so about an hour or more per new episode.
Lines already recorded in `ep*/takes/` are used as they are, so the two clips in `scam-pilot` need no voice work.
If `python3 -m venv` fails for lack of `python3-venv`, use `uv venv` and `uv pip install` instead.
The voice setup needs Python 3.10–3.12 or `uv`. Debian's own Python may be newer: then use `uv`.

## 3. Check before anyone sees it
```bash
.venv/bin/python -m unittest discover -s tests
.venv/bin/python blocky/pipeline/voices.py say ton "ทดสอบเสียง" /tmp/ton.wav
.venv/bin/python blocky/make.py check blocky/series/scam-pilot/ep2
node -e 'require("playwright").chromium.launch().then(b => b.close()).then(() => console.log("browser ok"))'
```
Then start the dashboard on a spare port, bound to 127.0.0.1, and see that `/api/health` answers and `/flow` opens after login.

## 4. Go live (ask first)
- Run the dashboard as a service with `Restart=always`, the environment above, and a `PATH` that finds `node`, `ffmpeg` and `claude`.
  For a user service also `loginctl enable-linger`, so that it runs without a login.
- Way B: either a second public hostname for the new copy (the old site stays as it is), or the owner decides to replace the old one.
- Way back: the old commit (A) or the old service (B). Keep it until the owner says it is no longer needed.

## 5. The owner's part, in the browser
1. `/flow` shows the connected YouTube channel. Press "ใช้ช่องนี้" if it is the right one: nothing is uploaded before that.
   Press "เชื่อมบัญชี" there for a new channel, or if `/flow` says that the login or the statistics permission is missing.
   Google asks which account and channel: choose the one this series posts to.
2. `/flow` → ▶. After a restart the loop comes back by itself.
3. `scam-town` tells real cases only, each story alone, without numbers. `scam-pilot` holds the two older fictional clips: do not start its loop.

## หน้าเว็บ

`/` คือ Autopilot หน้าเดียว (ที่อยู่เดิม `/flow` กับ `/blocky` พามาที่นี่) เชื่อม YouTube ได้ในหน้านี้ แดชบอร์ดระบบ 2D เปิดด้วย `SHORTCLIP_OLD_DASHBOARD=1` ที่ `/old`

## ตารางโพสต์

ตั้งวันและเวลาได้ในกล่อง "ตารางโพสต์" ของหน้า `/flow` หรือ `python3 blocky/autopilot.py schedule scam-town thu,fri,sat --hour 19`
ค่าเริ่มต้นคือ พฤหัส ศุกร์ เสาร์ 19:00 เวลาไทย (มาจากผลวิจัยข้ามช่อง ยังไม่ใช่สถิติของช่องเรา) เมื่อมีสถิติพอ ลูปจะทดสอบเวลาอื่นเอง
คลิปที่ YouTube รับไปแล้วจะไม่เลื่อนตามตารางใหม่
