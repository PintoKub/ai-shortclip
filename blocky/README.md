# Blocky ShortClip — คลิปตัวบล็อก 3 มิติ แนวตลก จากศูนย์ถึงไฟล์โพสต์

Workflow สำหรับช่อง **เมืองนี้โจรเยอะ** (`scam-town`) กับ **ฮึสป่วนเมือง** (`huss-town`) และช่องแนวเดียวกัน: คลิปแนวตั้ง 1080×1920 30fps ยาว 50–70 วิ
ตัวละครบล็อก 3 มิติวาดด้วยโค้ด (Three.js) **ทุกเฟรมคำนวณจากเวลา t เท่านั้น** เรนเดอร์ซ้ำได้ผลเท่าเดิมทุกครั้ง
เสียงฮึส เสียงลูกบาส และเพลง สังเคราะห์เองทั้งหมด (ไม่มีไฟล์ลิขสิทธิ์ของใคร)

```
ไอเดีย ─▶ ① new: นักเขียน ⇄ นักวิจารณ์ (ไม่เกิน 2 รอบ) → ผู้กำกับแบ่งช็อต ─▶ ② check (gate อัตโนมัติ, ฟรี)
      ─▶ ③ คุณอ่านบทแล้ว approve ─▶ ④ build:
           voice (TTS แยกเสียงตามตัวละคร) → timeline (จุดเดียวที่กำหนดเวลาทุกอย่าง)
           → look (ถ่ายทุกช็อต → ตรวจเรขาคณิต + Visual QA ดูภาพจริง → ผู้กำกับแก้ → ดูซ้ำ ไม่เกิน 2 รอบ)
           → audio (เสียงประกอบ/เพลง/มิกซ์ −14 LUFS) → render → qa → snap → cover
      ─▶ ⑤ คุณดู draft.mp4 + snaps แล้วโพสต์ (หรือใช้ระบบโพสต์เดิมใน dashboard)
```

## ควบคุมผ่านเว็บ: Blocky Studio
เปิดแดชบอร์ด (`python3 dashboard/server.py` หรือเว็บที่ deploy ไว้ เช่น ai.pintokub.org) แล้วกด **🧱 Blocky Studio** (หรือไปที่ `/blocky`)
- **ห้องทำงานของเอเจนต์**: 12 โต๊ะ (นักเขียน · นักวิจารณ์ · ผู้กำกับ · Visual QA เป็น Claude ที่เหลือเป็นโค้ดฟรี)
  โต๊ะที่กำลังทำงานจะขยับ มีบอลลูนคำพูดบอกว่ากำลังทำอะไรอยู่ (เช่น "เขียน shots.json", "เฟรม 812/1925") และแถบความคืบหน้า
- **จอห้องวาด**: ระหว่างเรนเดอร์เห็นเฟรมล่าสุดของนักวาดทุกคนสด ๆ เสร็จแล้วกลายเป็นเครื่องเล่นคลิป + ปก
- **เอเจนต์กำลังทำอะไร**: ฟีดทุกการกระทำ รวมถึงเครื่องมือที่ Claude ใช้ตอนเขียนบท (อ่าน/เขียนไฟล์/รัน gate) และค่าใช้จ่าย
- **ปุ่ม**: ✨ สร้างตอนใหม่ (หรือกดจากแผนซีซัน) · 🔎 ตรวจ · ✅ อนุมัติบท · 🎬 สร้างคลิป · รันเฉพาะขั้น · ⏹ หยุด
- **แท็บ**: บท (สีตามบีต) · ไทม์ไลน์ (เพลง/บท/ฮึส + เส้นตามคลิปที่เล่น) · ภาพทุกช็อต · ผล QA

ทุกงานเขียน log สดลง `EPDIR/out/events.jsonl` (รันจาก CLI ก็โชว์บนเว็บ) ใช้ล็อกอินเดียวกับแดชบอร์ดเดิม

## เอเจนต์ 4 ตัว (Claude) และ skill ที่ใช้
| เอเจนต์ | skill (`.claude/skills/`) | อ่าน | เขียน | โค้ดตรวจซ้ำอย่างไร |
|---|---|---|---|---|
| นักเขียน | `clip-writer` | bible, channel, facts, ตอนก่อน | `script.json` | gate บท + ทุกข้อเท็จจริงต้องมีลิงก์ใน `facts.json` |
| นักวิจารณ์ | `clip-critic` | บท + facts | `review.json` | ผ่านเมื่อทุกคะแนน ≥ 7 และ safety ≥ 9 โค้ดดูตัวเลข ไม่ดูคำว่า pass |
| ผู้กำกับ | `clip-director` | บท + `vocab.json` | `shots.json` | gate คำศัพท์ + ช็อตที่แก้แล้วพังจะถูกคืนค่าเดิม |
| Visual QA | `clip-visual-qa` | ภาพทุกช็อต | `out/visual_review.json` | ภาพที่ไม่ได้เปิดดูจริง ถือว่ายังไม่ตรวจ |

- งบรวมของเอเจนต์ต่อหนึ่งคำสั่ง ตั้งที่ `channel.json` → `budget_usd` (ค่าเริ่มต้น $2) ใช้จริงเท่าไรดู `out/agent_costs.jsonl`
- โมเดลต่อเอเจนต์ตั้งที่ `config/models.json` (`writer`, `critic`, `director`, `look`)
- `"visual_qa": true` ใน `channel.json` เปิดขั้น look ใน `build` ช่องที่ไม่เปิดใช้ `make.py review EPDIR` ดูอย่างเดียวได้
- คำที่ซับตัดผิด Visual QA จะเติมลง `thai_words.txt` ให้เอง
- **กฎเฉพาะช่อง** ใน `channel.json` → `gates`: `facts` (ต้องมีแหล่งอ้างอิง), `hidden_prop` (ซ่อนของหนึ่งชิ้นก่อนเฉลย), `flag_card` (ป้ายเตือนหนึ่งใบ)

## ติดตั้ง (ครั้งเดียว)
```bash
pip install -r requirements.txt scipy        # + edge-tts ถ้าเครือข่ายเข้าได้
cd blocky/engine && npm ci && cd ../..        # three.js
# ต้องมี ffmpeg, Node 22+, Chromium ของ Playwright, และ claude CLI (สำหรับขั้น new เท่านั้น)
```

## ใช้งาน
```bash
python3 blocky/make.py new --series huss-town --ep 2 --idea "หาคนฮึสแทน"   # Claude 3 ตัว
python3 blocky/make.py check   blocky/series/huss-town/ep2
python3 blocky/make.py approve blocky/series/huss-town/ep2
python3 blocky/make.py build   blocky/series/huss-town/ep2                   # ฟรี ยกเว้น Visual QA ถ้าช่องเปิดใช้
python3 blocky/make.py review  blocky/series/huss-town/ep2                   # Visual QA อย่างเดียว ไม่แก้อะไร
python3 blocky/make.py direct  blocky/series/huss-town/ep2                   # แก้บทเองแล้ว ให้ผู้กำกับแบ่งช็อตใหม่
python3 blocky/make.py build   blocky/series/huss-town/ep2 --only snap       # ดูภาพทุกช็อตเร็ว ๆ (~15 วิ)
python3 blocky/make.py preview blocky/series/huss-town/ep2                   # เปิด URL ที่พิมพ์ออกมา: เล่น + เลื่อนดู
```
ผลลัพธ์อยู่ที่ `EPDIR/out/` (ไม่เข้า git): `draft.mp4`, `cover.png`, `snaps/*.png`, `timeline.json`, `mix.wav`, `qa.json`

**ค่าใช้จ่าย:** ตัวเลขจริงจาก EP.1 ของ `scam-town` (โมเดล sonnet ราคาเทียบเท่า API): บท + วิจารณ์ 2 รอบ + แบ่งช็อต $1.07, Visual QA + แก้ 2 รอบ $0.93 **รวม $1.99 ต่อตอน**
เสียง ภาพ เพลง เรนเดอร์ฟรี `build` ซ้ำโดยไม่แก้บทหรือช็อต จะไม่เสียค่า Visual QA อีก

## โครงสร้าง
| ที่อยู่ | หน้าที่ |
|---|---|
| `make.py` | CLI ทุกขั้น (new / check / approve / build / preview) |
| `vocab.json` | ทุกคำที่เอนจินวาดได้ (ท่า หน้า ฉาก แสง พร็อพ จอมือถือ เพลง) + แผนที่และกล้องของแต่ละฉาก |
| `thai_words.txt` | คำไทยที่ห้ามตัดกลางคำในซับ |
| `pipeline/agents.py` | รันเอเจนต์ คุมงบ บันทึกค่าใช้จ่าย ตรวจงานเอเจนต์ |
| `pipeline/tts.py` | เสียงพากย์ เปลี่ยน engine ได้: `gtranslate` (ร่าง) / `edge` / `gcloud` (มีไลเซนส์ ใช้ตอนหารายได้) |
| `pipeline/timeline.py` | วางเวลาทุกบรรทัด ฮึส ลูกบาส ช็อต เพลง คาราโอเกะ → `timeline.json` |
| `pipeline/audio.py` | สังเคราะห์ฮึส ลูกบาส ลม เพลง 10 แบบ แล้วมิกซ์ + loudnorm |
| `pipeline/validate.py` | gate: บท, คำศัพท์ช็อต, ความยาว, QA วิดีโอ |
| `engine/index.html` + `blocky.js` | ตัวละคร ท่า หน้า กล้อง ซับ ป้าย end card ปก และ `auditAt` (หาหน้าที่ถูกบัง) |
| `engine/sets.js` `props.js` `phone.js` | ฉากบ้าน/ห้องลับ/สถานี · ของประกอบ · จอมือถือ |
| `engine/render.cjs` | เรนเดอร์เป็น mp4 (หลาย worker), snapshot, cover, preview server |
| `series/<slug>/bible.json` | series bible (รูปแบบเดียวกับระบบ planner เดิม) |
| `series/<slug>/channel.json` | ชื่อช่อง เสียงพากย์ หน้าตาตัวละคร (สี หมวก ของติดตัว) ข้อความปก |
| `series/<slug>/epN/` | `script.json` + `shots.json` (เข้า git) และ `out/` (ไม่เข้า git) |

## สัญญาที่ห้ามแตะ
- เวลา **ทั้งหมด** มาจาก `timeline.json` — ภาพและเสียงอ่านไฟล์เดียวกัน จึงไม่มีทางเหลื่อม (เช่น ลูกบาสกระทบพื้นตรงเสียง "ตุ้บ")
- เอนจินห้ามใช้ `Date.now()` / `Math.random()` / แอนิเมชัน CSS ตอนเรนเดอร์ ใช้ `rng(seed)` และค่าจาก t เท่านั้น
- เพิ่มท่า/ฉาก/เอฟเฟกต์ใหม่ = วาดในเอนจิน **และ** เพิ่มคำใน `vocab.json` (เทสต์จะฟ้องถ้ามีคำที่ไม่ได้วาด)
- เว็บปลอมที่โชว์บนจอต้องลงท้าย `.example` เสมอ gate จะไม่ยอมชื่อที่อาจเป็นเว็บจริง

## ลิขสิทธิ์ / นโยบาย
- ห้ามใช้ชื่อ โลโก้ ฟอนต์ ตัวละคร หรือเสียงของเกมจริงหรือคลิปมีมต้นฉบับ — ใช้แค่ "ไอเดีย" ฮึส ฮึส ฮึส (เสียงหายใจ) ซึ่งเราสังเคราะห์เอง
- เสียงพากย์ `gtranslate`/`edge` ไม่มีไลเซนส์เชิงพาณิชย์: ก่อนเปิดรายได้ ตั้ง `voice.engine` = `gcloud` ใน `channel.json` และใส่ `GOOGLE_TTS_API_KEY`
- ติดป้าย "เนื้อหาสร้างด้วย AI" ตามนโยบาย YouTube/TikTok ตอนโพสต์
