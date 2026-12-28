# PLAN — AI ShortClip v2 and the YouTube channel it feeds

Status: **draft, waiting for the owner's approval** (28 Dec 2026). Nothing below is built yet unless it says "exists".

## 1. Recommendation in short

1. **Do not start from zero.** Keep the blocky 3D engine, the publisher, the planner and the dashboard. Rebuild the
   layer that is missing: a full agent team with skills, one job flow, and a feedback loop from YouTube numbers.
2. **Channel niche: Thai scam-awareness comedy**, working title **เมืองนี้โจรเยอะ** ("This town is full of crooks").
   One real scam per episode, acted out by the blocky cast. Three alternatives are in section 3.
3. **Shorts to be found, long videos to earn.** YouTube's entry bar for Shorts doubles on 1 Feb 2027, so the same
   episodes must also be rendered as 16:9 compilations.

## 2. What exists today

Checked on 28 Dec 2026: 132 tests pass, and `huss-town/ep1` was voiced, mixed and drawn as 21 snapshots (64.1 s long).

| Part | State | Decision |
|---|---|---|
| `blocky/` — Three.js engine, 1 JSON per episode, $0 render | works | **Base of v2** |
| `shortclip/` + `orchestrator.py` — 2D pipeline where Claude redraws each episode (~$1.2) | works | Keep planner, publisher, covers, database. Freeze the 2D animator as legacy |
| `dashboard/` + Blocky Studio | works | Keep, add the new agents as desks |
| `agents/*.md` — planner, writer, blocky writer | prompts only | Turn into skills |
| Animator skills named in `CLAUDE.md` | **not installed** here | Not needed by the blocky engine |
| Topic research, script critic, visual QA, analytics | **missing** | Build |

Faults seen in the EP.1 frames that every automatic gate passed:
- the fence covers ไข่ตุ๋น's face in the twist shot (l16);
- `ห่วงบาสมาตลอด` is split as `ห่วง|บา|สมา|ตลอด`, so the subtitle breaks inside a word (l15);
- the shirt number and the stage banner collide with text (l08, l13).

These are why v2 adds an agent that looks at the pictures.

## 3. Niche

Scores are my judgement (5 = best), not measured data. "Engine fit" = how little new 3D work it needs.

| Idea | Demand | Topic supply | Engine fit | Income beyond ads | Risk | Total /25 |
|---|---|---|---|---|---|---|
| **A. เมืองนี้โจรเยอะ** — scams as comedy | 4 | 5 | 5 | 5 (banks, telecoms, insurers) | 4 | **23** |
| B. ตำนานบล็อก — Thai ghost and mystery stories | 5 | 5 | 3 | 2 | 3 | 18 |
| C. เงินเดือนแรก — money and work life, ages 20–30 | 3 | 4 | 4 | 5 | 3 | 19 |
| D. ฮึสป่วนเมือง — current meme comedy | 3 | 2 | 5 | 2 | 3 | 15 |

**Why A**
- The problem is large: about 220,475 reports and 8,595 million baht lost, Jan–Aug 2026 [1].
- New scams keep appearing, so the show does not run dry, and each episode is truly different. That matters for section 4.
- It reuses the town, the cast and the crowd that already exist.
- Not known: I found no view counts for Thai animated scam channels. Thairath and Thai PBS already make scam clips, so
  the pilot in section 8 has to prove demand.

**Why not B first:** suspense content in Thailand reportedly doubled [2], but the field is crowded and it needs new night
sets. It is the fallback if A fails its pilot.

### Show format (A)
- **You** just moved to Block Town. **ไข่ตุ๋น** falls for everything. **นายก** makes it worse.
- **พี่หมวกดำ** is the crook, in a new disguise each time. A black hat is hidden in every episode *before* the reveal.
  Viewers hunt for it in the comments.
- Beats: hook (money about to leave) → setup → three escalating pressure tricks → twist (how it worked) → cliff.
- Each episode ends with **one** warning sign to remember, and 1441 on screen.

First 10 episodes: ① unclaimed parcel ② "sell your bank account" (mule) ③ get paid to like clips ④ fake police video call
⑤ guaranteed-profit investing ⑥ a hacked friend borrows money ⑦ too-cheap shop page ⑧ money-draining app
⑨ loan with a fee up front ⑩ online romance, and พี่หมวกดำ is unmasked.

### Content rules
- Teach the warning signs, never a working recipe. No real victims, brands, banks or officers.
- Every factual claim needs a source URL from the research cache, otherwise the gate refuses the script.
- Aimed at ages 18–35 and older relatives. The blocky look must not drift into "made for kids".

## 4. YouTube facts the plan depends on

| Fact | Effect on the plan |
|---|---|
| From **1 Feb 2027** new applicants need 1,000 subscribers plus **20M Shorts views in 90 days** or **8,000 watch hours in 365 days** (was 10M / 4,000) [3] | 20M is ~222,000 views a day. 8,000 hours is ~120,000 views at 4 min each. **The long-form route is the realistic one** |
| Shorts ad money then also needs 10M views per 90 days, every month [3] | Treat Shorts as advertising for the channel |
| Shorts pay roughly $0.01–0.10 per 1,000 views (blog estimates, not Thai data) [4] | Income plan = long-form, then sponsors |
| Templated AI series, or characters in the same situation with the same outcome, cannot be monetised. AI use itself is allowed [5] | Originality gate; 3 good episodes a week, not 3 a day |
| Clearly animated content does not have to be disclosed as AI [6] | Still label it. TikTok labels stay on |
| Since 2 Nov 2026 API uploads from unaudited apps are no longer forced to private [7] | The existing publisher can post publicly. You still click |
| `gtranslate` and `edge` voices have no commercial licence (repo notes) | Move to Google Cloud TTS **before the first public upload**: 30 Thai Chirp 3 HD voices [8], first 1M characters a month free, then $30 per 1M [9] |

YouTube's own pages are blocked from this container. These facts come from search results that quote them, so read [3] and
[5] yourself once before launch.

## 5. How the agents work

LLM agents only where judgement is needed. Everything else is plain code, which is free and repeatable.

```
 ┌───────────────────────── lessons.md (what worked, what did not) ◀───────────────────────┐
 ▼                                                                                          │
① Scout ─▶ ② Fact-checker ─▶ ③ Writer ⇄ ④ Critic ─▶ gate ─▶ 👤 YOU approve the script      │
                                          (max 2 rounds)              │                     │
   ┌──────────────────────────────────────────────────────────────────┘                     │
   ▼                                                                                        │
⑤ Director ─▶ voice ─▶ timeline ─▶ sound ─▶ snapshots ─▶ ⑥ Visual QA ─▶ render ─▶ video QA  │
   ▲                                             │ (max 2 fixes)                │           │
   └──────────── fix list per shot ◀─────────────┘                              ▼           │
                              ⑦ Packager (title, cover, caption) ─▶ 👤 YOU approve + post ─▶ ⑧ Analyst
```

| # | Agent | Reads | Writes | May not |
|---|---|---|---|---|
| ① | Scout | news, 1441 alerts, `lessons.md` | `topics.json`: 10 ranked ideas | pick the topic (you do) |
| ② | Fact-checker | topic | `facts.json`: claim + URL | use a claim with no source |
| ③ | Writer | series bible, facts, lessons | `script.json` | give camera directions |
| ④ | Critic | script, last 5 scripts | `review.json`: score + fixes | rewrite the script itself |
| ⑤ | Director | script, engine vocabulary | `shots.json` | change narration |
| ⑥ | Visual QA | snapshots | `visual_review.json`: faults per shot | pass a shot it did not open |
| ⑦ | Packager | script, snapshots | 3 titles, 3 covers, captions | promise what the clip does not show |
| ⑧ | Analyst | YouTube Analytics | `lessons.md` | draw a rule from one video |

Code steps (no LLM): gates, voice, timeline, sound mix, render, video QA, long-form assembly, upload.

**Cost guard:** script writing is measured at $0.3–0.8 per episode in this repo. The added agents are unmeasured. Each call
gets a hard `--max-budget-usd` cap, with a total cap of **$2 per episode**, and the pilot reports the real figure.

## 6. Skills

Each is a `.claude/skills/<name>/SKILL.md` in this repo, so the same instructions work in the dashboard, in the terminal and
in a cloud session.

| Skill | Used by | Built from |
|---|---|---|
| `clip-scout` | ① | new |
| `clip-facts` | ② | `tools/lore_research.py`, extended to official Thai sources |
| `clip-writer` | ③ | `agents/writer.md` + `blocky/agents/writer.md`, merged |
| `clip-critic` | ④ | the writer's self-check, moved to a separate judge, plus an originality check |
| `clip-director` | ⑤ | the shot half of `blocky/agents/writer.md` |
| `clip-visual-qa` | ⑥ | new; uses the EP.1 faults as its first examples |
| `clip-packager` | ⑦ | `shortclip/thumbnail.py` |
| `clip-analyst` | ⑧ | new |
| `clip-episode` | you | new: runs one episode end to end, stops at both approvals |
| `clip-series` | you | `agents/planner.md`: new channel or season |

Third-party skills needed: **none**. HyperFrames is needed only for the frozen 2D pipeline.

## 7. Changes to the code

- **One vocabulary file.** Actions, moods, effects and places are listed in three files today. Move them to
  `blocky/vocab.json`, read by engine, gate and skills.
- **Sets as plug-ins.** The basketball court and party plaza are hard-wired. Split them into `engine/sets/*.js` and add:
  street, bedroom, shop, police station, call centre.
- **New props and effects:** phone screen with chat, incoming call, bank balance dropping, parcel, disguises, warning-sign card.
- **Channel signature instead of `huss`.** The breath sound becomes one setting per channel.
- **16:9 output.** 1080×1920 is hard-coded in five places. Shots get an optional wide camera.
- **Two voices.** A narrator plus a crook voice.
- **Thai word list** for `pythainlp`, so subtitles do not break inside words.
- **One job flow.** Blocky episodes run through `orchestrator.py` with the two approvals, instead of the separate
  `APPROVED` file.
- **Analytics.** Read-only YouTube Analytics access, added to the existing Google sign-in.

## 8. Order of work

> **Status:** phase 1 is built. The loop that was phase 5 is built too (`blocky/autopilot.py`, page `/flow`), with a
> `playbook.json` that code changes only on evidence instead of a free-text `lessons.md`. Phase 3 waits for your approval of
> EP.1, a YouTube connection and a licensed voice. Phase 4 (long-form) is not started.

| Phase | Delivers | Done when |
|---|---|---|
| **1. Pilot episode** | vocabulary file, sets and props for EP.1–3, skills ③④⑤⑥, series bible | EP.1 of the new show renders, and Visual QA catches the three known EP.1 faults on the old episode |
| **2. Full flow** | skills ①②⑦, one job flow, new desks in the Studio, licensed voice | `clip-episode` runs idea → finished clip with only your two approvals |
| **3. Launch** | EP.1–3 posted, 7 more scripts ready | 3 clips public |
| **4. Long-form** | 16:9 render, bridge scenes with new narration, chapters | first 8–10 minute video, not just clips joined together |
| **5. Learning loop** | skill ⑧, weekly report | the writer uses `lessons.md` |

**Posting:** 3 Shorts a week (Tue, Thu, Sat 19:00) and 1 long video every two weeks. Each Short links to the long one.

**Decision after 10 Shorts** (targets from the existing channel plan, not YouTube benchmarks):

| Result | Action |
|---|---|
| ≥ 70% stay past 3 s **and** ≥ 35% finish | continue, start long-form |
| Good start, weak finish | shorten to 35–45 s, move the twist earlier |
| Weak start twice after a new opening | switch to niche B with the same engine |

## 9. What only you can do

1. Choose the niche and the channel name.
2. Create the YouTube channel and turn on two-step verification.
3. Claude access for the machine that runs the pipeline: an API key or `claude login`.
4. A Google Cloud project with billing for the voice, before launch.
5. Read each script and watch each clip.

## 10. Risks

| Risk | Guard |
|---|---|
| YouTube calls it mass-produced | Critic compares each script with the last 5: new scam, set, disguise and ending |
| Wrong or outdated advice | source URL per claim; you approve the script |
| It teaches scammers | content rules in section 3, checked by the Critic |
| Nobody watches | 10-clip pilot and a ready fallback niche |
| Costs creep up | budget caps and spend shown per episode |

## Sources

1. [Biz Today Station — AOC 1441 figures](https://biztodaystation.co.th/40291/)
2. [Positioning — YouTube Thailand 2026 insight](https://positioningmag.com/digital/115962)
3. [YouTube — Partner Program updates](https://support.google.com/youtube/blog/451804019/updates-to-the-youtube-partner-program-new-earning-opportunities-changes-to-eligibility)
4. Range from a search summary of several 2026 guides (including [Shopify](https://www.shopify.com/ae/blog/youtube-shorts-monetization) and [NoGood](https://nogood.io/blog/youtube-shorts-monetization/)); not traced to a single page
5. [YouTube Help — channel monetization policies](https://support.google.com/youtube/answer/1311392?hl=en)
6. [YouTube Help — disclosing GenAI content](https://support.google.com/youtube/answer/14328491?hl=en)
7. [YouTube Data API — revision history](https://developers.google.com/youtube/data/revision_history)
8. [Google Cloud — supported voices](https://docs.cloud.google.com/text-to-speech/docs/list-voices-and-types)
9. [Google Cloud — Text-to-Speech pricing](https://cloud.google.com/text-to-speech/pricing)
