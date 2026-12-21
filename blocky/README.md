# Blocky ShortClip — คลิปตัวบล็อก 3 มิติ แนวตลก จากศูนย์ถึงไฟล์โพสต์

Workflow ใหม่สำหรับช่อง **ฮึสป่วนเมือง** (และช่องแนวเดียวกัน): คลิปแนวตั้ง 1080×1920 30fps ยาว 50–70 วิ
ตัวละครบล็อก 3 มิติวาดด้วยโค้ด (Three.js) **ทุกเฟรมคำนวณจากเวลา t เท่านั้น** เรนเดอร์ซ้ำได้ผลเท่าเดิมทุกครั้ง
เสียงฮึส เสียงลูกบาส และเพลง สังเคราะห์เองทั้งหมด (ไม่มีไฟล์ลิขสิทธิ์ของใคร)

```
ไอเดีย ─▶ ① new: Claude เขียน script.json + shots.json ─▶ ② check (gate อัตโนมัติ, ฟรี)
      ─▶ ③ คุณอ่านบทแล้ว approve ─▶ ④ build:
           voice (TTS) → timeline (จุดเดียวที่กำหนดเวลาทุกอย่าง) → audio (ฮึส/ลูกบาส/เพลง/มิกซ์ −14 LUFS)
           → render (Chromium เรนเดอร์ทีละเฟรม) → qa (ขนาด/fps/ความยาว/ความดัง) → snap (ภาพทุกช็อต) → cover
      ─▶ ⑤ คุณดู draft.mp4 + snaps แล้วโพสต์ (หรือใช้ระบบโพสต์เดิมใน dashboard)
```

## ควบคุมผ่านเว็บ: Blocky Studio
เปิดแดชบอร์ด (`python3 dashboard/server.py` หรือเว็บที่ deploy ไว้ เช่น ai.pintokub.org) แล้วกด **🧱 Blocky Studio** (หรือไปที่ `/blocky`)
- **ห้องทำงานของเอเจนต์**: 9 โต๊ะ (นักเขียน Claude → ผู้ตรวจบท → นักพากย์ → ผู้กำกับ → ฝ่ายเสียง → นักวาด → QA → ช่างภาพ → ดีไซเนอร์)
  โต๊ะที่กำลังทำงานจะขยับ มีบอลลูนคำพูดบอกว่ากำลังทำอะไรอยู่ (เช่น "เขียน shots.json", "เฟรม 812/1925") และแถบความคืบหน้า
- **จอห้องวาด**: ระหว่างเรนเดอร์เห็นเฟรมล่าสุดของนักวาดทุกคนสด ๆ เสร็จแล้วกลายเป็นเครื่องเล่นคลิป + ปก
- **เอเจนต์กำลังทำอะไร**: ฟีดทุกการกระทำ รวมถึงเครื่องมือที่ Claude ใช้ตอนเขียนบท (อ่าน/เขียนไฟล์/รัน gate) และค่าใช้จ่าย
- **ปุ่ม**: ✨ สร้างตอนใหม่ (หรือกดจากแผนซีซัน) · 🔎 ตรวจ · ✅ อนุมัติบท · 🎬 สร้างคลิป · รันเฉพาะขั้น · ⏹ หยุด
- **แท็บ**: บท (สีตามบีต) · ไทม์ไลน์ (เพลง/บท/ฮึส + เส้นตามคลิปที่เล่น) · ภาพทุกช็อต · ผล QA

ทุกงานเขียน log สดลง `EPDIR/out/events.jsonl` (รันจาก CLI ก็โชว์บนเว็บ) ใช้ล็อกอินเดียวกับแดชบอร์ดเดิม

## ติดตั้ง (ครั้งเดียว)
```bash
pip install -r requirements.txt scipy        # + edge-tts ถ้าเครือข่ายเข้าได้
cd blocky/engine && npm ci && cd ../..        # three.js
# ต้องมี ffmpeg, Node 22+, Chromium ของ Playwright, และ claude CLI (สำหรับขั้น new เท่านั้น)
```

## ใช้งาน
```bash
python3 blocky/make.py new --series huss-town --ep 2 --idea "หาคนฮึสแทน"   # ~$0.3–0.8 (Claude)
python3 blocky/make.py check   blocky/series/huss-town/ep2
python3 blocky/make.py approve blocky/series/huss-town/ep2
python3 blocky/make.py build   blocky/series/huss-town/ep2                   # ฟรี ทั้งหมดรันในเครื่อง
python3 blocky/make.py build   blocky/series/huss-town/ep2 --only snap       # ดูภาพทุกช็อตเร็ว ๆ (~15 วิ)
python3 blocky/make.py preview blocky/series/huss-town/ep2                   # เปิด URL ที่พิมพ์ออกมา: เล่น + เลื่อนดู
```
ผลลัพธ์อยู่ที่ `EPDIR/out/` (ไม่เข้า git): `draft.mp4`, `cover.png`, `snaps/*.png`, `timeline.json`, `mix.wav`, `qa.json`

**ค่าใช้จ่าย:** เฉพาะขั้น `new` (Claude เขียนบท) ~$0.3–0.8 ต่อตอน — เสียง ภาพ เพลง เรนเดอร์ ฟรีทั้งหมด
(ต่างจาก pipeline เดิมที่ให้ Claude วาด composition ใหม่ทุกตอน ~$1.2/ตอน: ที่นี่ตอนใหม่เป็นแค่ข้อมูล JSON)

## โครงสร้าง
| ที่อยู่ | หน้าที่ |
|---|---|
| `make.py` | CLI ทุกขั้น (new / check / approve / build / preview) |
| `agents/writer.md` | prompt ของ Claude: กฎบท + **คำศัพท์ช็อต** + แผนที่เมือง |
| `pipeline/tts.py` | เสียงพากย์ เปลี่ยน engine ได้: `gtranslate` (ร่าง) / `edge` / `gcloud` (มีไลเซนส์ ใช้ตอนหารายได้) |
| `pipeline/timeline.py` | วางเวลาทุกบรรทัด ฮึส ลูกบาส ช็อต เพลง คาราโอเกะ → `timeline.json` |
| `pipeline/audio.py` | สังเคราะห์ฮึส ลูกบาส ลม เพลง 8 แบบ แล้วมิกซ์ + loudnorm |
| `pipeline/validate.py` | gate: บท, คำศัพท์ช็อต, ความยาว, QA วิดีโอ |
| `engine/index.html` + `blocky.js` | ฉาก ตัวละคร ท่า หน้า กล้อง ซับ ป้าย ฮึส! end card ปก |
| `engine/render.cjs` | เรนเดอร์เป็น mp4 (หลาย worker), snapshot, cover, preview server |
| `series/<slug>/bible.json` | series bible (รูปแบบเดียวกับระบบ planner เดิม) |
| `series/<slug>/channel.json` | ชื่อช่อง เสียงพากย์ หน้าตาตัวละคร (สี หมวก ของติดตัว) ข้อความปก |
| `series/<slug>/epN/` | `script.json` + `shots.json` (เข้า git) และ `out/` (ไม่เข้า git) |

## สัญญาที่ห้ามแตะ
- เวลา **ทั้งหมด** มาจาก `timeline.json` — ภาพและเสียงอ่านไฟล์เดียวกัน จึงไม่มีทางเหลื่อม (เช่น ลูกบาสกระทบพื้นตรงเสียง "ตุ้บ")
- เอนจินห้ามใช้ `Date.now()` / `Math.random()` / แอนิเมชัน CSS ตอนเรนเดอร์ ใช้ `rng(seed)` และค่าจาก t เท่านั้น
- เพิ่มท่า/เอฟเฟกต์ใหม่ = เพิ่มใน `blocky.js` **และ** ใน `pipeline/validate.py` (ACTS/FX/...) **และ** ใน `agents/writer.md`

## ลิขสิทธิ์ / นโยบาย
- ห้ามใช้ชื่อ โลโก้ ฟอนต์ ตัวละคร หรือเสียงของเกมจริงหรือคลิปมีมต้นฉบับ — ใช้แค่ "ไอเดีย" ฮึส ฮึส ฮึส (เสียงหายใจ) ซึ่งเราสังเคราะห์เอง
- เสียงพากย์ `gtranslate`/`edge` ไม่มีไลเซนส์เชิงพาณิชย์: ก่อนเปิดรายได้ ตั้ง `voice.engine` = `gcloud` ใน `channel.json` และใส่ `GOOGLE_TTS_API_KEY`
- ติดป้าย "เนื้อหาสร้างด้วย AI" ตามนโยบาย YouTube/TikTok ตอนโพสต์
