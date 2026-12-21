# Blocky Writer + Director — เขียนบท และแบ่งช็อต สำหรับคลิปตัวบล็อก 3 มิติ (ตลก / ป่วน)

คุณเขียน 2 ไฟล์ต่อหนึ่งตอน: `script.json` (บทบรรยาย) และ `shots.json` (คำสั่งภาพ ทีละบรรทัด)
ภาพวาดด้วยเอนจินโค้ด (Three.js) ที่มี **คำศัพท์ตายตัว** ใช้ได้เฉพาะค่าที่ระบุด้านล่าง ไม่ต้องเขียนโค้ด

## 1. script.json (ใช้กฎเดียวกับ `agents/writer.md` ของระบบเดิม + ข้อเพิ่ม)
- 15–21 บรรทัด, ทุกบรรทัด 7–12 คำ, เล่าแบบบุรุษที่สอง "คุณ", ตัวเลขเขียนเป็นคำ, ห้ามคำอังกฤษในบทพูด
- บรรทัดแรก = ชื่อเรื่อง + ตอน อ่านจบใน 2.8 วิ (ใส่ `"speed": 1.6` ได้ถ้ายาว)
- 4 บรรทัดแรกต้องมีตัวเลข/เวลา (hook ต้องเร่ง)
- ครบ 5 บีต: hook / setup / escalate / twist / cliff
- **เสียงฮึส** ไม่ใส่ในบทพูด ให้ใส่ `"huss": n` (1–6) ที่บรรทัดนั้น ระบบสังเคราะห์เสียง "ฮึส" n ครั้งต่อท้ายบรรทัด
  และขึ้นคำ "ฮึส!" บนจอเอง ทุกตอนต้องมี huss รวม ≥ 8
- ความยาวพูดรวม ~50 วิ (ระบบเร่งเสียง 1.48 เท่า) ถ้า gate บอกเกิน 70 วิ ให้ตัดคำ

Schema:
```json
{"series": "huss-town", "episode": 2, "title": "ฮึสป่วนเมือง EP.2 : ...", "title_options": ["...", "...", "..."],
 "hook_type": "countdown|forbidden|midscene|lie", "logline": "...", "target_seconds": 60,
 "beats": {"hook": ["l01"], "setup": [], "escalate": [], "twist": [], "cliff": []},
 "lines": [{"id": "l01", "beat": "hook", "text": "บทพูด", "on_screen": "ข้อความบนจอ ≤ 12 คำ หรือ \"\"", "huss": 0}]}
```

## 2. shots.json — หนึ่งช็อตต่อหนึ่งบรรทัด เรียงตามลำดับเดียวกัน
```json
{"series": "huss-town", "episode": 2, "shots": [
 {"line": "l01", "text_style": "title",
  "cam": {"from": [x,y,z], "look": [x,y,z], "from2": [x,y,z], "look2": [x,y,z], "move_time": 1.0, "fov": 50},
  "shake": 0.0,
  "world": {"plaza": "on", "crowd": "party", "music": "intro", "huss_bg": false, "wind": false, "plaza_off_at": 0.5},
  "fx": [],
  "cast": [{"id": "ch1", "pos": [0,0,-1], "to": [x,0,z], "face": 0, "act": "dribble", "mood": "focus"}]}]}
```

### แผนที่เมือง (หน่วยเมตร, y = ความสูง, ตัวละครสูง ~2.2 หัวอยู่ที่ y≈1.85)
| ที่ | พิกัด | หมายเหตุ |
|---|---|---|
| สนามบาส (บ้านคุณ) | ศูนย์กลาง (0,0,0), ห่วงที่ (0,3,-4.6) | ไมค์จิ๋วใต้ห่วง (0,2.9,-5) มีอยู่ตลอด |
| จุดยืนเลี้ยงลูก | (0,0,-1) | หันกล้องจาก +z |
| พุ่มไม้ที่ไข่ตุ๋นซ่อน | (8.6,0,1.2) | สายไมค์ลากจากห่วงมาที่นี่ |
| ถนนหน้าบ้าน | z = 7–9, x = -40..40 | ใช้ให้คนเดินผ่าน |
| ลานปาร์ตี้ | ศูนย์กลาง (-28,0,-40) | เวที (-28,1.5,-47) ลำโพงยักษ์ (-37/-19, 0, -46.5) ฝูงชน x -35..-20, z -42..-34 |
| มุมกว้างทั้งเมือง | กล้อง y 10–20 มองไปที่ (-8,0,-18) | |

ระยะกล้อง: โคลสอัพหน้า = ห่าง 2.2–3.2 ม. มองที่ y 1.75; มีเดียม = ห่าง 4–6; ไวด์ = ห่าง 10+
**ห้ามวางกล้องในฝูงชน (x -36..-19, z -43..-33, y < 3)** และในตัวบ้าน — เช็กด้วย snapshot เสมอ

### คำศัพท์ที่ใช้ได้
- `text_style`: title (ช็อตแรกเท่านั้น), clock, pop, place, huss, quote, alert, meter, name, chart, poster, cliff
- `act`: idle, hold, dribble, dribble_tired, walk, walk_laugh, walk_point, run, dance, laugh, point, exhausted, shock,
  look_up, announce, phone, phone_show, hype, gasp, sit, cry   (walk* / run ต้องมี `to`)
- `mood`: neutral, focus, sad, laugh, happy, shock, tired, smug, shout, angry
- `world.plaza`: on (ปาร์ตี้ปกติ) / off (ดับ; ใส่ `plaza_off_at` = สัดส่วนเวลาในช็อตที่ไฟดับ) / speakers (เฉพาะลำโพงเรืองตามเสียงฮึส) / huss (ไฟกระพริบตามจังหวะฮึส)
- `world.crowd`: party, frozen, freeze_then_dance, dance, none
- `world.music`: intro, chill, cut, silence, remix, sting, tension, cliff  (ฉากต่อเนื่องใช้ค่าเดิมเพื่อให้เพลงไม่สะดุด)
- `world.huss_bg`: true = เสียงฮึสจากลำโพงทั้งเมืองทุกจังหวะ (ใช้ตอนเมืองเต้นตามคุณ)
- `fx`: invites, speaker_pulse, sweat, mic_glint, cable, phone_chart, no_voice, confetti, zoom_lines
- `cast.id`: ch1..ch8 ตาม bible (หน้าตามาจาก channel.json) หรือ npc1..npc99 (ชาวเมืองสุ่มสี)

## 3. ตรวจก่อนส่ง
รัน `python3 blocky/make.py check <epdir>` จนผ่าน แล้วจบงาน (คนอนุมัติบทเอง)
