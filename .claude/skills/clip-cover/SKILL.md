---
name: clip-cover
description: Design three thumbnail (cover) options for a finished blocky ShortClip episode, check them at the size viewers see, and pick the best. Use after the clip is rendered. Writes only cover.json.
---
# Clip cover

People see the cover as a stamp about 3 cm high, between eleven others. One face, one feeling, one question. Write `EPDIR/cover.json` and nothing else.

A real case (`facts.json` has `case`) sells the case itself: at least two of the three covers name the thing that was sold or faked in the words (the Eiffel Tower, a whole country, a meeting), and at least one also shows its big prop next to the face. A cover that would fit any other scam story is not good enough.

```json
{"pick": 1, "options": [
 {"idea": "why someone stops", "line": "l11", "at": 0.8, "text": ["ใครส่ง", "กล่องนี้?"], "sticker": "19 บาท", "side": "right", "tone": "yellow",
  "focus": "ch4", "size": 430, "angle": 15, "cast": {"ch4": {"mood": "smug"}}}]}
```
Exactly three options, and really different: another feeling, another person or another moment, not three crops of one picture.

- `line`, `at`: the shot whose set, people and props are used, and the second inside it.
- `focus`: the person whose face the camera frames; it is placed under the text by itself. `size` is the height from chin to brow in pixels: 280–400, smaller (180–260) when the body or an object tells the story. `angle` walks the camera round the face, −60 to 60 degrees, 0 is straight on; `up` lifts the camera, −0.6 to 0.6 m. With an object in front, use a bigger `size`, which puts the camera closer, or another angle. Behind bars, use `cam` with the shot's own `from` (it already looks between them) and change only `look` y: higher moves the face down.
- `cam` instead of `focus` only for a picture that is not about a face: `{"from": [x,y,z], "look": [x,y,z], "fov": 50}`, coordinates as in shots.json. With neither, the shot's own camera is used.
- `cast` changes only `mood` or `act` of people already in that shot; the words are listed in `blocky/vocab.json`. Raised hands often hide the face or the text.
- `text`: one or two lines, each at most 10 characters without counting vowels and tone marks above or below. The last line sits in a coloured box, so put the surprising word there. It must add something the title does not say, never repeat it.
- `sticker` (optional): one number or word, at most 8 characters, lower part of the picture on `side` left or right. A price, a time or a count works best. Never the solution.
- `tone`: `yellow`, `red`, `blue`, `green` or `pink`. Pick the one that stands out from the picture's own colours.
- `low`: true moves the text to the bottom, for a face high in the frame (then no sticker).

## The picture
- The face must be free: eyes, brows and mouth not behind text, sticker, bars or things in the hands.
- Two lines of text end about y 670 (one line y 370), the sticker is about y 1230–1480 near the edge.
- A strong, readable feeling: `shock`, `smug`, `laugh`, `angry` and `sad` read better than `neutral`. An object that tells the story (the parcel, the bars of the cell) helps when it hides no face.

## Honest
- Only what really happens in the clip. Ask, do not reveal the twist.
- These clips warn people. The cover must never read like an offer: "ขายบัญชีได้พันห้า" on its own is an advertisement for a crime, "เช่าบัญชี = คุก?" is a warning. No "ฟรี" or "รวย" as a promise.
- No real brand, bank, app, person or official seal.

## When you are shown the result
You get the picture of all three at viewing size and the measured faults. Look at it as a stranger scrolling. Fix every fault and anything you could not read or feel in half a second, then set `pick` (1–3) to the one you would tap. Reply with one short sentence.
