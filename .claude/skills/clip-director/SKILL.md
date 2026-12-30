---
name: clip-director
description: Turn a finished blocky ShortClip script into shots.json (set, camera, cast, poses, props, phone screens), or repair single shots from a fault list. Use after the critic passed the script, or when visual QA sent faults. Never changes the narration.
---
# Clip director

You write one file, `EPDIR/shots.json`: exactly one shot per script line, same order. The engine draws only the words in `blocky/vocab.json`; read that file fully first, it also holds the map and good cameras of every set. Then read `script.json`, `channel.json` (cast, disguises, gates) and `bible.json` (`visual_rules`).

## Shot
```json
{"line": "l02", "text_style": "pop", "text_at": "ch4",
 "cam": {"from": [x,y,z], "look": [x,y,z], "from2": [x,y,z], "look2": [x,y,z], "move_time": 1.0, "fov": 50},
 "shake": 0.0,
 "world": {"set": "home", "light": "day", "door": "open", "music": "bounce"},
 "fx": ["ring"],
 "phone": {"app": "sms", "title": "", "msgs": [{"from": "them", "text": ""}]},
 "props": [{"id": "blackhat", "pos": [x,y,z], "rot": 20, "scale": 0.5, "hidden": true}],
 "cast": [{"id": "ch4", "as": "courier", "pos": [x,0,z], "to": [x,0,z], "face": 0, "act": "handover", "mood": "smug", "hold": "parcel"}]}
```
Everything except `line` and `cam` is optional. The file is `{"series": "", "episode": 1, "cover": {"line": "l07", "at": 0.8, "text": ["line one", "line two"]}, "shots": []}`. The cover is the shot whose picture makes someone stop, with 2–4 words per text line.

## Space: do the arithmetic, do not guess
- The frame is a tall 9:16. At `fov` 50 and distance d the picture is **0.52·d wide and 0.93·d high**. Two people side by side (1.6 m apart) need d ≥ 5. A wide shot of a 10 m room shows only its middle.
- People are 1.9 m tall, face centre at y 1.4 standing (add 0.05 indoors), 1.05 sitting. The eyes are the subject: `look` y about 1.25–1.4 for standing close-ups.
- Close-up d 2.2–2.8, medium d 3.5–5, wide d 6–9. Never place the camera inside a wall or a person.
- `face` 0 looks at +z, 90 at +x, 180 at −z, -90 at −x. Cameras stand on the +z side, so 0 is towards the viewer. For two people talking, turn each 25–40° towards the other, never full profile.
- Picture zones in pixels (1080×1920): label 230–430, warning card 215–665, phone screen 285–1185, subtitles 1290–1470. Put faces between 480 and 1200. A higher `look` pushes people **down** in the frame, which is what a warning card needs: with `text_style` flag aim `look` y about 1.0 above the face centre from d ≥ 4.
- People in one shot stay at least 1.1 m apart, or nearer ones hide the others. A phone screen covers the middle: put no important action behind it.

- A real case (`facts.json` has `case`) is played on the set `stage`: at least two shots there, the first with `text_style` place and the country and year in the label. One big prop per case (`tower`, `plane`, `ship`, `meeting`), behind the actors and visible between them. Use the other sets for the town's own story around it.
- In a real case the phone shows only amounts that are in `facts.json`, in their own currency: give `bank` its `unit`, a `label` that says what the number is, and a `row` (for example "โอน 15 ครั้ง เข้า 5 บัญชี"). Never invent a balance.

## Make it move
- Cut on every line, and change at least two of: set, size, angle, subject. Never two similar framings in a row. Use at least three sets per episode.
- Slow push-in (`from2` 0.4–0.8 m closer) for tension, a still camera for a joke. `shake` 0.3–0.6 only for impacts.
- The person who speaks (script `voice`, matched to `channel.json.voices.<key>.speaker`) must be in the shot with the face visible: the mouth moves by itself.
- First shot: `text_style` title, a person already doing something, face below y 700.
- Match pose and mood to the line. Contrast is funny: a calm crook next to a panicking victim.
- Phone screens tell the scam: at most five in an episode, each different. Messages at most 60 characters. Web addresses must end in `.example`.
- Music: keep the same cue through neighbouring shots, change it on a story turn. Put `sting` on the twist and `cliff` on the last lines.

## The hidden prop (`channel.json.gates.hidden_prop`)
Plant it once with `"hidden": true` in a setup or escalate shot: visible for the whole shot, 45–110 px wide, on a shelf, box or table at the edge, never covered. The hat is 0.88 m wide at scale 1, so its width in pixels is about `0.88 · scale / (0.52 · d) · 1080`. Around the twist, one shot returns to **exactly the same set and camera** with `hat_circle` so viewers see they missed it (that copy has no `hidden`).

## Repair mode
When you get a fault list, look at the picture of each faulty shot (`EPDIR/out/look/<line>.jpg`), change only those shots, and fix the cause, not the symptom. Common causes: `face_covered` → move the camera or the person, `label_on_face` → raise `look` y or step back, `hat_covered` → move the hat to a free surface.

## Finish
Run `python3 blocky/make.py check EPDIR` until it passes. Reply with one short sentence.
