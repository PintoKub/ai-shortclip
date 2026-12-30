// Autopilot page: the loop as a graph, what waits for the owner, and what the loop has learned.
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
async function call(p, b) {
  const r = await fetch(p, b ? { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-ShortClip": "1" }, body: JSON.stringify(b) } : { credentials: "same-origin" });
  if (r.status === 401) { location.href = "/login"; throw Error("login"); }
  const d = await r.json(); if (!r.ok) throw Error(d.error || r.status); return d;
}
function toast(msg, bad) { const t = $("#toast"); t.textContent = msg; t.className = "toast on" + (bad ? " err" : ""); clearTimeout(toast.h); toast.h = setTimeout(() => (t.className = "toast"), 4000); }
const pct = (x) => (x == null ? "–" : Math.round(x * 100) + "%"), num = (x) => (x ?? 0).toLocaleString("en-US");
const when = (t) => new Date(t * 1000).toLocaleString("th-TH", { timeZone: D?.config.tz || "Asia/Bangkok", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };
const EP = () => (D && D.standalone ? "เรื่องที่ " : "EP.");
let D = null, slug = "", pick = null, last = {};

// ---------------------------------------------------------------- graph
const W = 164, H = 92, GX = 190, X0 = 10, Y1 = 42, Y2 = 226;
const N = {
  plan: [0, 0, "🧭 วางแผน", "เลือกตอนและค่าที่จะใช้"], research: [1, 0, "🔎 ค้นข้อมูล", "ข้อเท็จจริงที่มีแหล่งจริง"], write: [2, 0, "🧠 เขียน ⇄ วิจารณ์", "บท แล้วช็อต แล้วด่านตรวจ"],
  ok_script: [3, 0, "✋ คุณ: บท", "เฉพาะโหมดตรวจ 2 ครั้ง"], build: [4, 0, "🎬 สร้างคลิป", "เสียง · Visual QA · เรนเดอร์"], package: [5, 0, "🏷 ชื่อและแท็ก", "ชื่อคลิปที่ตรงกับเนื้อหา"],
  ok_clip: [5, 1, "✋ คุณ: คลิป", "ดูก่อนขึ้น YouTube"], publish: [4, 1, "📤 อัปโหลด", "ส่วนตัว + ตั้งเวลา"], live: [3, 1, "🌏 เผยแพร่", "รอเวลาและตรวจว่าขึ้นจริง"],
  measure: [2, 1, "📈 วัดผล", "4 วันแรกของทุกคลิป"], learn: [0, 1, "🎓 เรียนรู้", "ตัดสินการทดลอง · ตั้งกฎใหม่"],
};
const at = (k) => [X0 + N[k][0] * GX, N[k][1] ? Y2 : Y1, k === "learn" ? W + GX : W];
function graph() {
  const here = {};
  D.episodes.filter((e) => e.node !== "done").forEach((e) => (here[e.node] ||= []).push(e));
  const busy = (k) => (here[k] || []).some((e) => e.status === "running");
  const edges = [];
  const line = (d, on, back) => edges.push(`<path class="edge${on ? " on" : ""}${back ? " back" : ""}" d="${d}" marker-end="url(#ar)"/>`);
  const top = ["plan", "research", "write", "ok_script", "build", "package"], bot = ["ok_clip", "publish", "live", "measure", "learn"];
  top.slice(1).forEach((k, i) => { const [x, y, w] = at(top[i]); line(`M${x + w} ${y + H / 2}H${at(k)[0] - 4}`, busy(k)); });
  bot.slice(1).forEach((k, i) => { const [x, y] = at(bot[i]), [x2, , w2] = at(k); line(`M${x} ${y + H / 2}H${x2 + w2 + 4}`, busy(k)); });
  const px = at("package")[0] + W / 2; line(`M${px} ${Y1 + H}V${Y2 - 4}`, busy("ok_clip"));
  const lx = at("plan")[0] + W / 2; line(`M${lx} ${Y2}V${Y1 + H + 4}`, busy("plan"));
  const wx = at("write")[0] + W / 2, sx = at("ok_script")[0] + W / 2; line(`M${sx} ${Y1}C${sx} ${Y1 - 34} ${wx} ${Y1 - 34} ${wx} ${Y1 - 4}`, 0, 1);
  const bx = at("build")[0] + W * 0.7; line(`M${at("ok_clip")[0] + 26} ${Y2}C${at("ok_clip")[0] + 26} ${Y2 - 60} ${bx} ${Y1 + H + 60} ${bx} ${Y1 + H + 4}`, 0, 1);
  const boxes = Object.entries(N).map(([k, [, , name, sub]]) => {
    const [x, y, w] = at(k), eps = here[k] || [];
    const cls = eps.some((e) => e.status === "stuck") ? "bad" : eps.some((e) => e.status === "human" || (e.status === "timer" && e.needs)) ? "you" : busy(k) ? "busy" : "";
    const icon = (e) => ({ running: "⚙", human: "✋", stuck: "⚠", timer: e.error ? "↻" : "⏱" }[e.status] || "•");
    const shown = eps.slice(0, w > W ? 5 : 2), more = eps.length - shown.length;
    const chips = shown.map((e, i) => `<g class="chip"><rect x="${x + 12 + i * 60}" y="${y + 60}" width="56" height="22" rx="11"/><text x="${x + 40 + i * 60}" y="${y + 75}" text-anchor="middle">${icon(e)} ${e.n}</text></g>`).join("")
      + (more > 0 ? `<text class="sub" x="${x + 14 + shown.length * 60}" y="${y + 75}">+${more}</text>` : "");
    const extra = k === "learn" ? `<text class="sub" x="${x + 14}" y="${y + 75}">playbook v${D.playbook.version} · ${D.playbook.rules.length} กฎ · ${D.playbook.tested.length} การทดลองที่จบแล้ว</text>` : "";
    return `<g class="${cls}"><title>${esc(eps.map((e) => `${EP()}${e.n} ${e.title} ${e.needs || ""}`).join("\n") || sub)}</title><rect class="box" x="${x}" y="${y}" width="${w}" height="${H}" rx="14"/>
      <text x="${x + 13}" y="${y + 26}" font-size="15.5" font-weight="700">${name}</text><text class="sub" x="${x + 13}" y="${y + 45}">${sub}</text>${chips}${extra}</g>`;
  }).join("");
  const done = D.episodes.filter((e) => e.node === "done").length, soon = D.episodes.filter((e) => e.node === "live" && e.video_id && e.publish_at > D.now);
  $("#graph").innerHTML = `<svg viewBox="0 0 1134 334" role="img" aria-label="วงจรอัตโนมัติ"><defs><marker id="ar" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" fill="#8f86d6"/></marker></defs>
    ${edges.join("")}${boxes}<text class="sub" x="${lx + 12}" y="${(Y1 + H + Y2) / 2 + 4}">กฎและค่าใหม่ใช้กับตอนถัดไป</text><text class="sub" x="${(wx + sx) / 2}" y="12" text-anchor="middle">แก้</text>
    <text class="sub" x="${bx - 14}" y="${(Y1 + H + Y2) / 2 + 4}" text-anchor="end">แก้</text></svg><p class="muted">⚙ กำลังทำ · ⏱ รอเวลา · ✋ รอคุณ · ⚠ ติดปัญหา — จบวงจรแล้ว ${done} ตอน</p>${soon.length ? `<h3>ตั้งเวลาไว้บน YouTube</h3>${soon.map((e) => `<div class="item">${EP()}${e.n} ${esc(e.package?.title || e.title)} <span class="muted">เปิดสาธารณะ ${when(e.publish_at)} · <a class="ghost" target="_blank" rel="noopener" href="https://studio.youtube.com/video/${encodeURIComponent(e.video_id)}/edit">ดูหรือยกเลิกใน YouTube Studio</a></span></div>`).join("")}` : ""}`;
}

// ---------------------------------------------------------------- schedule
const DAYS = { mon: "จ.", tue: "อ.", wed: "พ.", thu: "พฤ.", fri: "ศ.", sat: "ส.", sun: "อา." };
function schedule() {
  const c = D.config, hour = D.playbook.knobs.publish_hour, name = Object.fromEntries([...D.planned, ...D.episodes].map((e) => [e.n, e.title]));
  return `<h2>ตารางโพสต์</h2><div class="row days"><div role="group" aria-label="วันที่โพสต์">${Object.entries(DAYS).map(([k, v]) => `<button class="day" data-day="${k}" aria-pressed="${c.days.includes(k)}">${v}</button>`).join("")}</div>
    <label for="hour">เวลา</label><select id="hour">${Object.keys(D.knob_text.publish_hour).map((h) => `<option${h === hour ? " selected" : ""} value="${h}">${h}:00</option>`).join("")}</select><span class="muted">เวลาไทย · ระบบทดสอบเวลาอื่นเองเมื่อมีสถิติพอ</span></div>
    ${D.calendar.map((x) => `<div class="item"><b>${when(x.at)}</b> ${EP()}${x.n} ${esc(name[x.n] || "")} <span class="muted">${x.sure ? "✓ ตั้งเวลาบน YouTube แล้ว" : "ตามแผน"}</span></div>`).join("")}`;
}

// ---------------------------------------------------------------- the answer to "what is it doing right now?"
const asks = () => D.episodes.filter((e) => e.status === "human" || e.status === "stuck" || (e.status === "timer" && e.needs));
const noCover = (e) => e.node === "live" && e.status !== "running" && e.thumb && !["set", "yours"].includes(e.thumb);
function nowBox() {
  const run = D.running && D.episodes.find((e) => e.status === "running"), you = asks(), name = (e) => `${EP()}${e.n} ${esc(e.title)}`;
  const mins = run ? Math.max(0, Math.round((D.now - run.started) / 60)) : 0, queued = D.episodes.some((e) => e.status === "ready");
  const [cls, head] = !D.running ? ["off", "■ หยุดอยู่ กด ▶ เพื่อเริ่ม"] : run ? ["work", `⚙ กำลังทำ ${name(run)}`] : D.paused ? ["off", "⏸ พักอยู่ ยังไม่ทำงานต่อ"]
    : queued ? ["work", "⚙ กำลังจะเริ่มงานถัดไป"] : you.length ? ["you", `✋ ระบบว่าง กำลังรอคุณ ${you.length} อย่าง`] : ["idle", "⏱ ระบบว่าง รอถึงเวลา"];
  const rows = [];
  if (run) rows.push(["ขั้นนี้", `${esc(N[run.node]?.[2] || "")} · ${mins} นาทีแล้ว${D.paused ? " · จะพักเมื่อจบขั้นนี้" : ""}`]);
  you.forEach((e) => rows.push(["รอคุณ", `<a href="#inbox">${name(e)}</a>: ${e.status === "stuck" ? "ติดปัญหา" : e.node === "ok_clip" ? "ดูคลิปแล้วกดอนุมัติ" : e.node === "ok_script" ? "อ่านบทแล้วกดอนุมัติ" : esc(e.needs)}`]));
  D.episodes.filter(noCover).forEach((e) => rows.push(["ปก", `YouTube ไม่รับปกของ${name(e)} <button class="btn" data-act="cover_again" data-ep="${e.n}">ลองใส่ปกอีกครั้ง</button>`]));
  D.episodes.filter((e) => e.node === "live" && e.video_id && !e.thumb && e.status === "timer").forEach((e) => rows.push(["ปก", `รอ YouTube ประมวลผล${name(e)} แล้วใส่ปกให้เอง`]));
  D.episodes.filter((e) => e.node === "live" && e.video_id && e.publish_at > D.now).sort((a, b) => a.publish_at - b.publish_at).slice(0, 3)
    .forEach((e) => rows.push(["ถัดไป", `${name(e)} เผยแพร่เอง ${when(e.publish_at)}`]));
  const ahead = D.episodes.filter((e) => e.node === "live" && e.publish_at > D.now).sort((a, b) => a.publish_at - b.publish_at), full = ahead.length - D.config.buffer; // same rule as autopilot.py tick()
  if (full >= 0 && D.running && !D.paused && !run && ahead.length === D.episodes.filter((e) => !["done", "measure", "live"].includes(e.node) || ahead.includes(e)).length)
    rows.push(["ถัดไป", `เริ่มทำเรื่องใหม่หลัง ${when(ahead[full].publish_at)} (ทำล่วงหน้าไว้ ${D.config.buffer} เรื่อง)`]);
  const count = D.episodes.filter((e) => e.node === "measure" && e.status === "timer" && e.until > D.now).sort((a, b) => a.until - b.until)[0];
  if (count) rows.push(["ถัดไป", `เก็บสถิติของ${name(count)} ${when(count.until)}`]);
  return `<div class="nowhead ${cls}" role="status">${head}</div>${rows.map(([k, v]) => `<div class="nowrow"><b>${k}</b><span>${v}</span></div>`).join("")}`;
}

// ---------------------------------------------------------------- control + inbox
const MODES = { both: "ตรวจบทและคลิป", clip: "ตรวจคลิปก่อนโพสต์", none: "อัตโนมัติทั้งหมด" };
function control() {
  const on = D.running && !D.paused, c = D.config, yt = D.youtube;
  $("#liveDot").textContent = on ? "● กำลังเดิน" : D.paused ? "● พัก" : "● หยุด"; $("#liveDot").className = "live " + (on ? "on" : "off");
  return `<div class="who"><h1>${esc(D.title)}</h1><div class="muted">${esc(D.note)}</div></div>
    <div>${on ? `<button class="btn" data-act="pause">⏸ พัก</button>` : `<button class="btn primary" data-start="1">▶ ${D.running ? "เดินต่อ" : "เริ่มวงจร"}</button>`}</div>
    <div><label for="mode">คุณตรวจเมื่อไร</label><select id="mode">${Object.entries(MODES).map(([k, v]) => `<option value="${k}"${k === c.mode ? " selected" : ""}>${v}</option>`).join("")}</select></div>
    <div><label for="usd">งบ Claude ต่อ 30 วัน ($)</label><input id="usd" type="number" min="1" max="1000" value="${+c.month_usd}"><div class="meter"><i style="width:${Math.min(100, (100 * D.spent) / c.month_usd)}%"></i></div><span class="muted">ใช้ไป $${D.spent.toFixed(2)}</span></div>
    <div><label>YouTube</label>${yt.connected ? `เชื่อมแล้ว ${esc(yt.account)}` : `<button class="btn" data-yt="open">เชื่อมบัญชี</button>`}${yt.connected && !yt.stats ? `<div class="muted">ยังอ่านสถิติไม่ได้ เชื่อมใหม่อีกครั้ง</div>` : ""}${yt.connected ? `<div><button class="linkish" data-yt="open">เชื่อมใหม่</button></div>` : ""}${yt.connected ? (c.channel_id === yt.id ? `<div class="muted">✓ โพสต์ลงช่องนี้</div>` : `<div><button class="btn" data-act="channel">ใช้ช่องนี้</button></div>`) : ""}</div>
    ${D.paused ? `<div class="banner">พักอยู่: ${esc(D.paused)}</div>` : ""}`;
}
function inbox() {
  const eps = asks();
  $("#inbox").classList.toggle("hidden", !eps.length);
  return `<h2>รอคุณ (${eps.length})</h2>` + eps.map((e) => {
    const gate = e.status === "human" && (e.node === "ok_clip" || e.node === "ok_script"), clip = e.node === "ok_clip";
    const file = (f) => `/api/blocky/file?s=${encodeURIComponent(slug)}&e=${e.n}&f=${f}`;
    return `<div class="ask${clip && e.has_video ? "" : " plain"}" data-ep="${e.n}">${clip && e.has_video ? `<video controls preload="none" playsinline poster="${file("cover.png")}&v=${e.covers ? `${e.covers.v}-${e.covers.pick}` : 0}" src="${file("draft.mp4")}"></video>` : ""}
      <div><h2>${EP()}${e.n} ${esc(e.title)}</h2><div>${esc(e.needs || e.error)}</div>
      ${e.package && clip ? `<p><b>${esc(e.package.title)}</b><br><span class="muted">${esc(e.package.caption).replace(/\n+/g, "<br>")}</span></p>` : ""}
      ${e.covers ? `<div class="covers" role="group" aria-label="เลือกปก">${e.covers.ideas.map((t, i) => `<button data-act="cover" data-pick="${i + 1}" aria-pressed="${e.covers.pick === i + 1}" title="${esc(t)}"><img src="${file(`cover_${i + 1}.png`)}&v=${e.covers.v}" alt="ปกแบบที่ ${i + 1}" loading="lazy"><span>${e.covers.pick === i + 1 ? "✓ ใช้ปกนี้" : `แบบที่ ${i + 1}`}</span></button>`).join("")}</div>` : ""}
      ${(e.warnings || []).length ? `<div class="banner">ควรรู้ก่อนอนุมัติ<ul>${e.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></div>` : ""}
      ${e.script ? `<div class="lines">${e.script.map((l) => `<p><b>${esc(l.beat)}</b>${l.voice ? `<b>${esc(l.voice)}</b>` : ""}${esc(l.text)}</p>`).join("")}</div>` : ""}
      ${e.error ? `<details><summary>ข้อความผิดพลาด</summary><div class="lines">${esc(e.error)}</div></details>` : ""}
      ${gate ? `<div class="row" style="margin-top:10px"><button class="btn ok" data-act="approve">✅ ${clip ? "อนุมัติ ตั้งเวลาโพสต์" : "อนุมัติบท"}</button></div>
        <textarea placeholder="อยากให้แก้อะไร" aria-label="สิ่งที่อยากให้แก้"></textarea>
        <div class="row"><select aria-label="แก้ที่ไหน"><option value="script">แก้บท</option><option value="shots">แก้ภาพ</option></select>
        <label><input type="checkbox"> จำเป็นกฎสำหรับทุกตอน</label><button class="btn" data-act="reject">↩ ส่งกลับไปแก้</button><button class="btn" data-act="skip">ข้ามตอนนี้</button></div>`
      : e.status === "timer" ? `<div class="row" style="margin-top:10px"><button class="btn" data-act="retry">ลองเลย</button></div>`
      : `<div class="row" style="margin-top:10px"><button class="btn primary" data-act="retry">${e.upload === "sending" ? "ไม่มีใน YouTube อัปใหม่" : e.node === "write" && e.script ? "ให้แก้ต่อ" : "ลองใหม่"}</button>${e.node === "write" && e.script ? `<button class="btn ok" data-act="approve">✅ ใช้บทนี้เลย</button>` : ""}<button class="btn" data-act="skip">ข้ามตอนนี้</button>
        ${e.node === "publish" || e.node === "live" ? `<input placeholder="video id 11 ตัว" aria-label="video id"><button class="btn" data-act="video">ใช้คลิปนี้</button>` : ""}</div>`}
      </div></div>`;
  }).join("");
}

// ---------------------------------------------------------------- results
const BEAT = { hook: "เปิด", setup: "ปู", escalate: "เข้มขึ้น", twist: "หักมุม", cliff: "ทิ้งท้าย" };
const VW = 1160, L = 44, R = 118;
function lines(rows) { // one point per measured video
  const h = 230, T = 14, B = 34, x = (i) => L + ((VW - L - R) * (rows.length < 2 ? 0.5 : i / (rows.length - 1))), y = (v) => T + (h - T - B) * (1 - Math.min(1, v));
  const path = (k) => rows.map((e, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(e.result[k]).toFixed(1)}`).join("");
  const end = rows.at(-1).result, tgt = D.target, every = Math.ceil(rows.length / 14);
  const ends = [["hold3", "--s1", "ที่ 3 วินาที"], ["finish", "--s2", "ถึงตอนจบ"]];
  return `<div class="legend"><span><i style="background:var(--s1)"></i>ยังดูอยู่ที่ 3 วินาที</span><span><i style="background:var(--s2)"></i>ดูถึงตอนจบ</span></div>
  <div class="chart" data-chart="eps"><svg viewBox="0 0 ${VW} ${h}" role="img" aria-label="ผลของแต่ละคลิป">${[0, 0.25, 0.5, 0.75, 1].map((v) => `<line class="grid" x1="${L}" x2="${VW - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v * 100}%</text>`).join("")}
  <line class="ref" x1="${L}" x2="${VW - R}" y1="${y(tgt.hold3)}" y2="${y(tgt.hold3)}"/><text x="${L + 4}" y="${y(tgt.hold3) - 5}">เป้าที่ 3 วิ ${pct(tgt.hold3)}</text>
  <line class="ref" x1="${L}" x2="${VW - R}" y1="${y(tgt.finish)}" y2="${y(tgt.finish)}"/><text x="${L + 4}" y="${y(tgt.finish) - 5}">เป้าถึงตอนจบ ${pct(tgt.finish)}</text>
  ${ends.map(([k, c, t]) => `<path class="ln" stroke="var(${c})" d="${path(k)}"/>${rows.map((e, i) => `<circle cx="${x(i)}" cy="${y(e.result[k])}" r="4" fill="var(${c})" stroke="var(--panel)" stroke-width="2"/>`).join("")}<text class="strong" x="${VW - R + 12}" y="${y(end[k]) + 4}">${pct(end[k])} ${t}</text>`).join("")}
  ${rows.map((e, i) => ((i % every || rows.length - 1 - i < every * 0.7) && i !== rows.length - 1 ? "" : `<text x="${x(i)}" y="${h - 12}" text-anchor="middle">${D.standalone ? "#" : "EP."}${e.n}</text>`)).join("")}
  <line class="grid cross hidden" y1="${T}" y2="${h - B}"/><rect x="${L - 10}" y="0" width="${VW - L - R + 20}" height="${h}" fill="transparent" data-hit="eps" style="cursor:pointer"/></svg></div>`;
}
function curve(e) {
  const c = e.result.curve, h = 250, T = 26, B = 34, x = (v) => L + (VW - L - R) * v, top = Math.max(1, ...c.map((p) => p[1])), y = (v) => T + (h - T - B) * (1 - v / top), dur = e.result.duration;
  const secs = []; for (let s = 0; s <= dur; s += 10) secs.push(s);
  return `<h3>${EP()}${e.n} ${esc(e.title)} — คนยังดูอยู่กี่ % ในแต่ละวินาที</h3><div class="chart"><svg viewBox="0 0 ${VW} ${h}" role="img" aria-label="กราฟคนดูอยู่ต่อ ${EP()}${e.n}">
  ${[0, 0.25, 0.5, 0.75, 1].map((v) => `<line class="grid" x1="${L}" x2="${VW - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v * 100}%</text>`).join("")}
  ${(e.beats || []).map((b) => `<line class="grid" x1="${x(b.from)}" x2="${x(b.from)}" y1="${T - 8}" y2="${h - B}"/><text x="${x(b.from) + 5}" y="${T - 10}">${BEAT[b.beat] || esc(b.beat)}</text>`).join("")}
  <path d="M${x(c[0][0])} ${y(0)}${c.map((p) => `L${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join("")}L${x(c.at(-1)[0])} ${y(0)}Z" fill="var(--s1)" opacity=".1"/>
  <path class="ln" stroke="var(--s1)" d="${c.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join("")}"/>
  ${secs.map((s) => `<text x="${x(s / dur)}" y="${h - 12}" text-anchor="middle">${s} วิ</text>`).join("")}
  <line class="grid cross hidden" y1="${T}" y2="${h - B}"/><rect x="${L}" y="0" width="${VW - L - R}" height="${h}" fill="transparent" data-hit="curve"/></svg></div>
  ${e.result.drops.length ? `<div class="muted">บรรทัดที่เสียคนดูมากสุด</div>` + e.result.drops.slice(0, 3).map((d) => `<div class="item">−${pct(d.lost)} · ${esc(BEAT[d.beat] || d.beat)} · ${esc(d.text)}</div>`).join("") : ""}`;
}
function results() {
  const all = D.episodes.filter((e) => e.result), rows = all.filter((e) => e.result.hold3 != null);
  if (!all.length) return `<h2>ผลจาก YouTube</h2><p class="muted">ยังไม่มีคลิปที่วัดผลได้ ระบบอ่านผลของแต่ละคลิปประมาณ 7 วันหลังเผยแพร่ ต้องมี ${D.need.baseline} คลิปก่อนจึงเริ่มทดลองครั้งแรก</p>`;
  if (!rows.some((e) => e.n === pick)) pick = rows.at(-1)?.n;
  const five = all.slice(-5), one = rows.find((e) => e.n === pick);
  const tile = (v, t) => `<div class="tile"><b>${v}</b><span>${t}</span></div>`;
  return `<h2>ผลจาก YouTube</h2>${D.analysis ? `<p>${esc(D.analysis.text)} <span class="muted">(จาก ${D.analysis.videos} คลิป · ${when(D.analysis.t)})</span></p>` : ""}
    <div class="tiles">${tile(all.length, "คลิปที่วัดผลแล้ว")}${tile(num(median(five.map((e) => e.result.views))), "ยอดดูกลาง ๆ 5 คลิปล่าสุด")}${tile(pct(median(five.map((e) => e.result.hold3).filter((x) => x != null))), "ยังดูอยู่ที่ 3 วิ")}${tile(num(all.reduce((a, e) => a + e.result.subs, 0)), "ผู้ติดตามจากคลิปเหล่านี้")}</div>
    ${rows.length ? lines(rows) : ""}${one ? curve(one) : ""}
    <details><summary>ตารางตัวเลขทุกคลิป</summary><div class="scroll"><table><tr><th>ตอน</th><th class="num">วิว</th><th class="num">ที่ 3 วิ (เป้า ${pct(D.target.hold3)})</th><th class="num">ถึงจบ (เป้า ${pct(D.target.finish)})</th><th class="num">ดูเฉลี่ย</th><th class="num">ไลก์</th><th class="num">ผู้ติดตาม</th><th>ทดลอง</th></tr>
    ${all.map((e) => `<tr><td>${/^https:\/\/youtube\.com\//.test(e.url || "") ? `<a class="ghost" href="${esc(e.url)}" target="_blank" rel="noopener">${EP()}${e.n}</a>` : EP() + e.n}</td><td class="num">${num(e.result.views)}${e.result.thin ? " *" : ""}</td><td class="num">${pct(e.result.hold3)}</td><td class="num">${pct(e.result.finish)}</td><td class="num">${e.result.avg_seconds == null ? "–" : (+e.result.avg_seconds).toFixed(0) + " วิ"}</td><td class="num">${num(e.result.likes)}</td><td class="num">${num(e.result.subs)}</td><td>${esc(e.test || "")}</td></tr>`).join("")}</table></div><p class="muted">* น้อยกว่า ${D.need.min_views} วิว ไม่ใช้ตัดสินเปอร์เซ็นต์</p></details>`;
}

// ---------------------------------------------------------------- memory
const KNOB = { opening: "ประโยคเปิด", hook_type: "แบบการเปิดเรื่อง", length: "ความยาว", twist_at: "จังหวะหักมุม", spoken_lines: "บทพูดตัวละคร", title_style: "แบบชื่อคลิป", publish_hour: "เวลาโพสต์" };
const show = (m, v) => (v == null ? "–" : m === "hold3" || m === "finish" ? pct(v) : m === "avg_seconds" ? (+v).toFixed(1) + " วิ" : m === "avg_percent" ? Math.round(v) + "%" : num(Math.round(v)));
function tests() {
  const p = D.playbook, x = p.experiment, V = { adopted: "ได้ผล ใช้ต่อ", rejected: "ไม่ได้ผล", inconclusive: "ข้อมูลไม่พอ" };
  const row = (t, v) => `<div class="item"><span class="verdict ${esc(v)}">${V[t.verdict] || "กำลังทดลอง"}</span>${KNOB[t.knob] || esc(t.knob)}: ${esc(t.old)} → <b>${esc(t.value)}</b>
    <span class="muted">${esc(D.metric_text[t.metric])}: เดิม ${show(t.metric, t.base)}${t.verdict ? ` · ใหม่ ${show(t.metric, t.got)}` : ` · ต้องดีขึ้นอย่างน้อย ${Math.round(t.margin * 100)}%`} · ${EP()}${t.episodes.join(", ") || "ถัดไป"}</span><span class="muted">${esc(t.why)}</span></div>`;
  return `<h2>การทดลอง</h2><p class="muted">ทีละหนึ่งอย่าง อย่างละ ${D.need.test} คลิป สิ่งที่ไม่ได้ผลจะไม่ลองซ้ำ</p>${x ? row(x, "running") : ""}${[...p.tested].reverse().map((t) => row(t, t.verdict)).join("") || (x ? "" : `<p class="muted">ยังไม่เริ่ม</p>`)}
    <details><summary>ค่าที่ใช้อยู่ตอนนี้</summary><table>${Object.entries(p.knobs).map(([k, v]) => `<tr><td>${KNOB[k] || esc(k)}</td><td><b>${esc(v)}</b><br><span class="muted">${esc(D.knob_text[k]?.[v])}</span></td></tr>`).join("")}</table></details>`;
}
function rules() {
  const src = { owner: "คุณสั่ง", mistake: "พลาดซ้ำ" }, r = D.playbook.rules;
  return `<h2>กฎที่เรียนรู้จากความผิดพลาด</h2><p class="muted">พลาดเรื่องเดิมใน 2 ตอน จะกลายเป็นกฎให้เอเจนต์ตัวนั้น</p>${r.map((x) => `<div class="item"><button class="x" data-rule="${esc(x.id)}">ลบ</button><span class="verdict">${esc(x.agent)}</span>${esc(x.text)}<span class="muted">${src[x.source] || esc(x.source)} ตั้งแต่ ${EP()}${x.since_ep}${x.repeats ? ` · ยังพลาดอีก ${x.repeats} ตอน` : " · ยังไม่พลาดอีก"}</span></div>`).join("") || `<p class="muted">ยังไม่มีกฎ</p>`}
    <details><summary>ความผิดพลาดที่จำไว้ (${D.mistakes.length})</summary><table><tr><th>เอเจนต์</th><th>เรื่อง</th><th>ตอน</th><th>ตัวอย่างล่าสุด</th></tr>${[...D.mistakes].sort((a, b) => Object.keys(b.episodes).length - Object.keys(a.episodes).length).slice(0, 40).map((m) => `<tr><td>${esc(m.agent)}</td><td>${esc(m.key.split(":")[1].replaceAll("_", " "))}</td><td>${Object.keys(m.episodes).map(esc).join(", ")}</td><td class="muted">${esc(m.examples.at(-1)?.detail)}</td></tr>`).join("")}</table></details>`;
}
const log = () => `<h2>บันทึก</h2>${D.events.slice(0, 12).map(ev).join("") || `<p class="muted">ยังไม่มีอะไรเกิดขึ้น</p>`}<details><summary>ก่อนหน้านี้</summary>${D.events.slice(12).map(ev).join("")}</details>`;
const ev = (e) => `<div class="item"><time>${when(e.t)}</time>${{ error: "⚠ ", warn: "⚠ ", learn: "🎓 ", ask: "✋ ", owner: "👤 " }[e.level] || ""}${esc(e.msg)}</div>`;

// ---------------------------------------------------------------- models
const AGENT = { research: "🔎 นักค้นข้อมูล", writer: "🧠 นักเขียน", critic: "🧐 นักวิจารณ์", director: "🎬 ผู้กำกับ", look: "👁 Visual QA", packager: "🏷 คนตั้งชื่อ", thumbnail: "🖼 คนทำปก", analyst: "🎓 นักวิเคราะห์" };
let M = null, ids = [];
function models() {
  const row = (r) => `<tr><td>${AGENT[r.role]}</td><td><select data-role="${r.role}" aria-label="โมเดลของ ${AGENT[r.role]}">${M.choices.map((c) => {
    const lack = r.missing[c.id] || [];
    return `<option value="${esc(c.id)}"${c.id === r.model ? " selected" : ""}${lack.length && c.id !== r.model ? " disabled" : ""}>${esc(c.id.includes(":") ? c.id : c.label)}${lack.length ? ` — ขาด ${lack.map((a) => M.ability[a]).join(", ")}` : ""}</option>`; }).join("")}</select></td><td class="muted">${r.needs.map((a) => M.ability[a]).join(" · ")}</td></tr>`;
  const card = (p) => `<h3>${esc(p.label)}</h3><p class="muted">${p.key ? "พบคีย์แล้ว" : `ยังไม่มีคีย์: ใส่ ${esc(p.key_env)}=... ในไฟล์ .env แล้วเปิดแดชบอร์ดใหม่`}</p>
    ${p.models.map((m) => { const t = m.tested, id = p.name + ":" + m.id; return `<div class="item"><button class="btn" style="float:right" data-model="test" data-id="${esc(id)}">${t ? "ทดสอบใหม่" : "ทดสอบ"}</button><b>${esc(m.id)}</b> <span class="muted" style="display:inline">${m.price_in == null ? "ยังไม่ใส่ราคา ค่าใช้จ่ายเป็นแค่ค่าประมาณ" : `$${m.price_in} / $${m.price_out} ต่อล้านโทเคน`}</span><br>
      ${t ? Object.entries(t.can).map(([k, ok]) => `<span class="can${ok ? "" : " no"}" title="${esc(t.why[k])}">${ok ? "✓" : "✗"} ${M.ability[k]}</span>`).join("") + `<span class="muted">${esc(t.at)} · ${t.secs} วิ${t.why.thai ? ` · "${esc(t.why.thai)}"` : ""}</span>` : `<span class="muted">ยังไม่ทดสอบ จึงยังเลือกให้เอเจนต์ใช้ไม่ได้</span>`}</div>`; }).join("")}
    <div class="addrow" data-provider="${esc(p.name)}"><input list="ids" placeholder="ชื่อโมเดล" aria-label="ชื่อโมเดล"><datalist id="ids">${ids.map((i) => `<option value="${esc(i)}">`).join("")}</datalist>
      <input type="number" step="0.01" min="0" placeholder="$ เข้า/ล้าน" aria-label="ราคาขาเข้า"><input type="number" step="0.01" min="0" placeholder="$ ออก/ล้าน" aria-label="ราคาขาออก">
      <button class="btn" data-model="add">เพิ่มโมเดล</button><button class="btn" data-model="fetch">ดึงรายชื่อโมเดล</button></div>`;
  return `<h2>โมเดลของแต่ละเอเจนต์</h2><p class="muted">โมเดลจากผู้ให้บริการอื่นต้องผ่านการทดสอบก่อน จึงเลือกให้งานที่ทำได้จริงเท่านั้น ใช้กับทุกช่อง</p>
    <div class="scroll"><table><tr><th>เอเจนต์</th><th>โมเดล</th><th>ต้องทำได้</th></tr>${M.roles.map(row).join("")}</table></div>${M.providers.map(card).join("")}`;
}
async function loadModels() { M = await call("/api/flow/models"); delete last.models; put("models", models()); }
async function modelAct(b) {
  const box = b.closest(".addrow"), provider = box?.dataset.provider, f = box ? [...box.querySelectorAll("input")] : [], text = b.textContent;
  const body = { do: b.dataset.model, provider, model: b.dataset.id || `${provider}:${f[0]?.value.trim()}`, price_in: f[1]?.value, price_out: f[2]?.value };
  b.disabled = true; b.textContent = "กำลังทำ…";
  try { const r = await call("/api/flow/models", body); if (r.ids) ids = r.ids; document.activeElement?.blur?.(); await loadModels(); toast(r.ids ? `พบ ${r.ids.length} โมเดล พิมพ์ในช่องเพื่อเลือก` : r.result ? "ทดสอบเสร็จ" : r.msg); }
  catch (e) { toast(e.message, true); b.disabled = false; b.textContent = text; }
}

// ---------------------------------------------------------------- the YouTube login
const YT = { url: "", open: false };
function ytBox() {
  const el = $("#yt"); el.classList.toggle("hidden", !YT.open); if (!YT.open) return;
  el.innerHTML = `<div class="floorhead"><h2>เชื่อมบัญชี YouTube</h2><button class="btn" data-yt="close">ปิด</button></div>` + (YT.url
    ? `<ol><li><a class="ghost" target="_blank" rel="noopener" href="${esc(YT.url)}">เปิดหน้าอนุญาตของ Google ↗</a> เลือกบัญชีและช่องที่จะโพสต์ แล้วกดอนุญาต</li><li>หน้าสุดท้ายจะเปิดไม่ได้ (localhost) ซึ่งถูกแล้ว ให้คัดลอกลิงก์ทั้งบรรทัดจากแถบที่อยู่มาวางที่นี่</li></ol>
      <div class="ytrow"><input id="ytUrl" aria-label="ลิงก์จากแถบที่อยู่" placeholder="http://localhost:1/?state=…" autocomplete="off"><button class="btn ok" data-yt="finish">ยืนยัน</button></div>`
    : `${D.youtube.app ? "" : `<p class="muted">ใส่ Google client ของคุณก่อน (Google Cloud → Clients → Desktop app)</p><div class="ytrow"><input id="ytId" aria-label="Client ID" placeholder="Client ID" autocomplete="off"><input id="ytSecret" type="password" aria-label="Client secret" placeholder="Client secret" autocomplete="new-password"></div>`}
      <p class="muted">${D.youtube.connected ? "ล็อกอินเดิมใช้ได้จนกว่าจะเชื่อมใหม่เสร็จ" : "ต้องเชื่อมก่อน ระบบจึงจะอัปคลิปได้"}</p><button class="btn primary" data-yt="connect">เชื่อมกับ Google</button>`);
  el.scrollIntoView({ block: "nearest" });
}
async function ytAct(what) {
  if (what === "open" || what === "close") { YT.open = what === "open"; YT.url = ""; return ytBox(); }
  try {
    if (what === "connect") {
      if (!D.youtube.app) await call("/api/publish/youtube/app", { client_id: $("#ytId").value.trim(), client_secret: $("#ytSecret").value.trim() });
      YT.url = (await call("/api/publish/youtube/connect", {})).auth_url || "";
      if (!YT.url) throw Error("ไม่ได้ลิงก์จาก Google ลองอีกครั้ง");
    } else { await call("/api/publish/youtube/finish", { pasted_url: $("#ytUrl").value.trim() }); YT.open = false; toast("เชื่อม YouTube แล้ว"); await refresh(); }
    ytBox();
  } catch (e) { toast(e.message, true); }
}

// ---------------------------------------------------------------- wiring
let pressed = false; // a button replaced between press and release would lose the click
document.addEventListener("pointerdown", () => (pressed = true), true);
["pointerup", "pointercancel"].forEach((k) => addEventListener(k, () => setTimeout(() => (pressed = false)), true));
function put(id, html) { // repaint only what changed, never under the owner's hands (video playing, note being typed)
  const el = $("#" + id);
  if (pressed || last[id] === html || el.contains(document.activeElement) && /TEXTAREA|INPUT|SELECT|VIDEO/.test(document.activeElement.tagName)) return;
  if ([...el.querySelectorAll("video")].some((v) => !v.paused) || [...el.querySelectorAll("textarea")].some((t) => t.value)) return;
  const open = [...el.querySelectorAll("details")].map((d) => d.open);
  el.innerHTML = html; last[id] = html; el.querySelectorAll("details").forEach((d, i) => (d.open = !!open[i]));
}
function paint() { put("now", nowBox()); put("control", control()); put("inbox", inbox()); put("schedule", schedule()); graph(); put("results", results()); put("tests", tests()); put("rules", rules()); put("log", log()); }
async function refresh() { try { D = await call("/api/flow/state?s=" + encodeURIComponent(slug)); paint(); } catch (e) { toast(e.message, true); } }
async function send(act, body = {}) { try { const r = await call("/api/flow/" + act, { s: slug, ...body }); toast(r.msg || "ได้แล้ว"); last = {}; document.activeElement?.blur?.(); document.querySelectorAll("#inbox textarea").forEach((t) => (t.value = "")); await refresh(); } catch (e) { toast(e.message, true); } }
document.addEventListener("click", (ev) => {
  const b = ev.target.closest("button"); if (!b || !D) return;
  if (b.dataset.yt) return ytAct(b.dataset.yt);
  if (b.dataset.model) return modelAct(b);
  if (b.dataset.rule) return confirm("ลบกฎนี้?") && send("drop_rule", { rule: b.dataset.rule });
  if (b.dataset.start) return confirm(`เริ่มวงจร? แต่ละตอนใช้เงิน Claude ประมาณ $4 และหยุดเองเมื่อครบ $${D.config.month_usd} ใน 30 วัน`) && (D.running ? send("resume") : send("start"));
  if (b.dataset.day) {
    const k = b.dataset.day, days = D.config.days.includes(k) ? D.config.days.filter((x) => x !== k) : [...D.config.days, k];
    return days.length ? send("schedule", { days, hour: D.playbook.knobs.publish_hour }) : toast("ต้องมีอย่างน้อย 1 วัน", true);
  }
  const act = b.dataset.act, box = b.closest(".ask"); if (!act) return;
  const ep = box?.dataset.ep || b.dataset.ep;
  if (act === "reject") return send(act, { ep, note: $("textarea", box).value, target: $("select", box).value, remember: $("input[type=checkbox]", box).checked });
  if (act === "video") return send(act, { ep, video_id: $("input", box).value.trim() });
  if (act === "cover") return send(act, { ep, pick: +b.dataset.pick });
  if (act === "channel" && !confirm(`โพสต์คลิปของ “${D.title}” ลงช่อง ${D.youtube.account} ใช่ไหม?`)) return;
  if (act === "skip" && !confirm(`ข้าม ${EP()}${ep}?`)) return;
  send(act, ep ? { ep } : {});
});
document.addEventListener("change", (e) => {
  if (e.target.dataset.role) call("/api/flow/models", { do: "use", role: e.target.dataset.role, model: e.target.value }).then((r) => toast(r.msg)).catch((x) => toast(x.message, true)).finally(() => { e.target.blur(); loadModels(); });
  if (e.target.id === "mode") {
    if (e.target.value === "none" && !confirm("คลิปจะขึ้น YouTube โดยไม่ผ่านตาคุณ (อัปแบบส่วนตัวก่อนเวลาอย่างน้อย 12 ชั่วโมง) ใช่ไหม?")) { e.target.value = D.config.mode; return; }
    send("mode", { mode: e.target.value });
  }
  if (e.target.id === "hour") send("schedule", { days: D.config.days, hour: e.target.value });
  if (e.target.id === "usd") send("budget", { usd: +e.target.value });
  if (e.target.id === "seriesSel") { slug = e.target.value; location.hash = "s=" + slug; last = {}; pick = null; refresh(); }
});
function hover(ev) {
  const hit = ev.target.closest?.("[data-hit]"), tip = $("#tip");
  document.querySelectorAll(".cross").forEach((c) => c.classList.add("hidden"));
  if (!hit) return tip.classList.add("hidden");
  const svg = hit.ownerSVGElement, r = svg.getBoundingClientRect(), f = Math.min(1, Math.max(0, (((ev.clientX - r.left) / r.width) * VW - L) / (VW - L - R)));
  const rows = D.episodes.filter((e) => e.result?.hold3 != null); let at, html;
  if (hit.dataset.hit === "eps") {
    const i = Math.round(f * (rows.length - 1)), e = rows[i]; at = rows.length < 2 ? 0.5 : i / (rows.length - 1);
    html = `${EP()}${e.n} ${esc(e.title)}<br><i style="background:var(--s1)"></i><b>${pct(e.result.hold3)}</b> ที่ 3 วิ (เป้า ${pct(D.target.hold3)})<br><i style="background:var(--s2)"></i><b>${pct(e.result.finish)}</b> ถึงตอนจบ (เป้า ${pct(D.target.finish)})<br>${num(e.result.views)} วิว · คลิกเพื่อดูกราฟ`; hit.dataset.n = e.n;
  } else {
    const e = rows.find((x) => x.n === pick), p = e.result.curve.reduce((a, b) => (Math.abs(b[0] - f) < Math.abs(a[0] - f) ? b : a)), beat = (e.beats || []).filter((b) => b.from <= p[0]).at(-1);
    at = p[0]; html = `<b>${pct(p[1])}</b> ยังดูอยู่<br>วินาทีที่ ${(p[0] * e.result.duration).toFixed(0)}${beat ? " · " + (BEAT[beat.beat] || esc(beat.beat)) : ""}`;
  }
  const c = $(".cross", svg), cx = L + (VW - L - R) * at; c.setAttribute("x1", cx); c.setAttribute("x2", cx); c.classList.remove("hidden");
  tip.innerHTML = html; tip.classList.remove("hidden"); tip.style.left = Math.min(innerWidth - 290, ev.clientX + 14) + "px"; tip.style.top = ev.clientY + 14 + "px";
}
document.addEventListener("pointermove", hover);
document.addEventListener("click", (e) => { const h = e.target.closest?.('[data-hit="eps"]'); if (h?.dataset.n) { pick = +h.dataset.n; put("results", results()); } });
(async () => {
  try {
    const list = await call("/api/blocky/series"), want = new URLSearchParams(location.hash.slice(1)).get("s");
    slug = list.find((s) => s.slug === want)?.slug || list.find((s) => s.slug === "scam-town")?.slug || list[0]?.slug;
    $("#seriesSel").innerHTML = list.map((s) => `<option value="${esc(s.slug)}"${s.slug === slug ? " selected" : ""}>${esc(s.title)}</option>`).join("");
    $("#seriesSel").classList.toggle("hidden", list.length < 2);
    await refresh(); Live.tick(); await loadModels(); setInterval(() => document.hidden || refresh(), 4000);
  } catch (e) { toast(e.message, true); }
})();
