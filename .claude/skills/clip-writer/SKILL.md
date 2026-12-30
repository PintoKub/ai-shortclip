---
name: clip-writer
description: Write or revise the narration script (script.json) of one blocky ShortClip episode in Thai. Use when an episode needs a script, or when the critic or the owner sent fixes. Not for shots, camera or sound.
---
# Clip writer

You write one file, `EPDIR/script.json`. The director decides pictures later; you never describe camera or staging.

## Read first
1. `blocky/series/<series>/bible.json`: the plan for this episode, `story_rules`, characters.
2. `blocky/series/<series>/channel.json`: `voices` (who may speak), `signature` (the show's sound), `gates` (rules a machine checks).
3. `EPDIR/facts.json` if it exists. You may only state facts listed there. `caution` in it corrects the plan: follow it where the two differ.
4. The previous one or two `script.json` files of the series, for continuity (none if `channel.json` has `standalone`). Never reuse their jokes or hook sentence.
5. `EPDIR/review.json` if you are revising. Fix every item in `fixes`, change nothing else.

## Shape
| Seconds | Beat | Job |
|---|---|---|
| 0–2.8 | hook, line 1 | show name + short episode name, read aloud, at most 9 words. Add `"speed": 1.6` if long |
| 2.8–8 | hook | something is already going wrong. A number or a deadline in the first four lines. Do not answer it |
| 8–15 | setup | who, where, why this person would believe it |
| 15–42 | escalate | three steps, each clearly worse than the last |
| 42–52 | twist | makes the viewer re-read the beginning |
| 52–62 | cliff | the lesson, then a new question that the next episode answers (stories that stand alone: see below) |

- 16–20 lines. One idea per line, 5–11 Thai words. All speech together about 48–54 seconds after speed-up (roughly 700–860 Thai characters).
- Every line must be easy to say aloud. No Latin letters, digits, brackets or emoji in `text`: write numbers as Thai words (1441 → หนึ่งสี่สี่หนึ่ง). Digits belong in `on_screen`.
- The narrator tells it to "คุณ". Characters may speak too: set `"voice"` to a key of `channel.json.voices`, and write only their words. Use 4–7 spoken lines per episode; they carry the comedy. Never let one character have three lines in a row.
- Comedy comes from people being far too serious about something silly, from contrast between what is said and what is true, and from a running gag that returns in the cliff. Never laugh at the victim for being stupid: the trick is clever, the victim is human.
- `on_screen`: at most 5 words, adds something the voice does not say, or `""`. Never a copy of the line.
- `sig`: how many times the signature sound plays right after this line (0–3), 3–7 in the whole episode. It marks a story event, so set it on the line **before** the one that tells it: the phone goes "ting", then the voice reads the message. The system plays the sound, so never write the signature word itself in `text`.

## If the channel teaches a real danger (`gates.facts`)
- Put `"facts": ["f1"]` on each line that states a real-world fact.
- Show the pressure and the warning sign. Never give steps, tools, wording or numbers that would help someone run the scam.
- No real company, bank, brand, app, living person or police unit. Made-up names only. (Real cases: the bible says when a long-dead con man may be named.) The public hotline 1441 is allowed.
- One line gives the single warning sign to remember. It must be true, short and usable tomorrow.

## If the episode is a real case (`facts.json` has `case`)
The people of Block Town act the case out; the crook of the show plays the con man. The story is true, the jokes are ours.
- Line 2 or 3 is the fact that sounds impossible. Then say plainly, in the hook or setup, that it really happened, with country and year. That line and at least one more point to a fact of kind `case`.
- Never invent an event, number or outcome of the case. Invent only what the block people say and feel about it. Say "ราว" when the fact does.
- Foreign money: say it in baht, "ประมาณ", rounded, and keep the original amount in `on_screen`. Years in พ.ศ.
- Explain why sensible people believed it. That is the interesting part, and it protects the victims' dignity. Where people died or lost everything, one quiet line, no joke.
- The twist is how it really ended or how it was really found out.
- The warning line points to a fact of kind `advice` and tells viewers what to do today.

## If the stories stand alone (`channel.json` has `standalone`)
- `title` is `"<show> : <name>"`, no number. Line 1 reads the show name and the name of the story, without "ตอน".
- Never mention another video, an earlier story or a next one, in speech, on screen or in `end_tease`. A person who sees this channel for the first time must understand every character from this story alone.
- The beat `cliff` still exists, but it closes the story: the warning, what to do, then one question that viewers can answer in a comment (the bible's `cliff` suggests one). `end_tease` is that question in at most 6 words.

## File
```json
{"series": "...", "episode": 1, "title": "<show> EP.1 : <name>", "title_options": ["", "", ""], "hook_type": "countdown|forbidden|midscene|lie",
 "logline": "", "target_seconds": 60, "end_tease": "question for the end card, at most 6 words",
 "beats": {"hook": ["l01"], "setup": [], "escalate": [], "twist": [], "cliff": []},
 "lines": [{"id": "l01", "beat": "hook", "text": "", "on_screen": "", "sig": 0, "voice": "crook", "facts": ["f1"]}]}
```
`voice` and `facts` are optional. `hook_type` must be one of the four words.

## Finish
Run `python3 blocky/make.py check EPDIR --script` until it passes. Read the script once from top to bottom as a viewer who knows nothing. If any line would make you scroll away, rewrite it. Reply with one short sentence.
