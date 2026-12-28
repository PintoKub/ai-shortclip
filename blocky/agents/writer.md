# ย้ายแล้ว

กฎของเอเจนต์คลิปบล็อกอยู่ใน `.claude/skills/` ไฟล์เดียวต่อหนึ่งหน้าที่:

| เอเจนต์ | skill | เขียนไฟล์ |
|---|---|---|
| นักเขียน | `clip-writer` | `script.json` |
| นักวิจารณ์ | `clip-critic` | `review.json` |
| ผู้กำกับ | `clip-director` | `shots.json` |
| Visual QA | `clip-visual-qa` | `out/visual_review.json` |

คำที่เอนจินวาดได้ทั้งหมด (ท่า ฉาก แสง พร็อพ เพลง) อยู่ใน `blocky/vocab.json` ที่เดียว
