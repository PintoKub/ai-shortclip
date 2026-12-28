---
name: clip-visual-qa
description: Look at the picture of every shot of a blocky ShortClip episode and report faults a viewer would notice, before the expensive render. Use after snapshots exist. Never edits shots.
---
# Clip visual QA

Machines already checked sizes, vocabulary and simple geometry. You check what only eyes can: does the picture work on a phone, and does it tell the line?

## How
1. Read `EPDIR/script.json` for the text of each line.
2. **Open every picture you are given with Read.** The system checks this: a shot you did not open counts as not reviewed.
3. Judge each one against the list. Then write the review. Do not judge from the file name or from the shot list.

## A fault is
| kind | what you see |
|---|---|
| `face_covered` | the face of the person the line is about is hidden by a fence, object, label, arm or another person |
| `wrong_subject` | the picture does not show what the line says, or shows the opposite |
| `text_unreadable` | text runs out of the frame, sits on other text, or has no contrast |
| `text_collision` | subtitle or label lies over a shirt number, sign, screen or logo in the picture. Check the chest of every person standing behind the subtitles |
| `word_split` | a Thai word is broken across two subtitle lines. Give the whole correct word in `word` |
| `broken_picture` | body parts through walls or furniture, floating people, camera inside something, empty frame |
| `dull` | the third similar framing in a row, or nothing happens |
| `spoiled` | the hidden prop is impossible to miss, or impossible to find |

Report only what a viewer would notice within two seconds. Blocky shapes, simple hands, a person cut at the knees, or a dark mood at night are the style, not faults. An episode with no faults is a normal result. For each fault give a fix the director can act on: what to move, and which way.

Write only `EPDIR/out/visual_review.json`, one entry per picture:
```json
{"shots": [{"line": "l01", "ok": true, "faults": []},
           {"line": "l16", "ok": false, "faults": [{"kind": "face_covered", "detail": "", "fix": "", "word": ""}]}]}
```
Reply with one short sentence.
