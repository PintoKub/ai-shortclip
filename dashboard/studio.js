// Blocky Studio — control the blocky pipeline and watch every agent work, live.
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
async function api(p) { const r = await fetch(p, { credentials: "same-origin" }); if (r.status === 401) { location.href = "/login"; throw Error("login"); } const d = await r.json(); if (!r.ok) throw Error(d.error || r.status); return d; }
async function post(p, b) { const r = await fetch(p, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-ShortClip": "1" }, body: JSON.stringify(b || {}) }); if (r.status === 401) { location.href = "/login"; throw Error("login"); } const d = await r.json(); if (!r.ok) throw Error(d.error || r.status); return d; }
function toast(msg, bad) { const t = $("#toast"); t.textContent = msg; t.className = "toast on" + (bad ? " err" : ""); clearTimeout(toast.h); toast.h = setTimeout(() => (t.className = "toast"), 3500); }
const fileUrl = (f, v) => `/api/blocky/file?s=${encodeURIComponent(S.slug)}&e=${S.ep}&f=${encodeURIComponent(f)}${v ? "&v=" + v : ""}`;

// the studio's staff: one desk per pipeline stage
const DESKS = [
  { id: "writer", name: "นักเขียน", who: "Claude", emoji: "🧠", color: "#ff3d7f", hat: "#7d3fd1" },
  { id: "gate", name: "ผู้ตรวจบท", who: "gate อัตโนมัติ", emoji: "🚦", color: "#ffd23f", hat: "#d1232a" },
  { id: "critic", name: "นักวิจารณ์", who: "Claude", emoji: "🧐", color: "#ff9fb8", hat: "#7a2a4a" },
  { id: "director", name: "ผู้กำกับ", who: "Claude", emoji: "🎬", color: "#f2c49b", hat: "#15151a" },
  { id: "voice", name: "นักพากย์", who: "TTS", emoji: "🎙", color: "#3dd6ff", hat: "#1f4fd6" },
  { id: "timeline", name: "คนจัดเวลา", who: "timeline", emoji: "⏱", color: "#ffe0b8", hat: "#5a4632" },
  { id: "look", name: "Visual QA", who: "Claude ดูทุกภาพ", emoji: "👁", color: "#8ff0d0", hat: "#17171d" },
  { id: "audio", name: "ฝ่ายเสียง", who: "เสียงประกอบ · เพลง · มิกซ์", emoji: "🎵", color: "#b6ff3d", hat: "#2e7d46" },
  { id: "render", name: "นักวาด", who: "Three.js", emoji: "🖌", color: "#ff7a1a", hat: "#ff7a1a" },
  { id: "qa", name: "QA", who: "ขนาด · ความดัง", emoji: "🔍", color: "#c9b3e8", hat: "#3b5ea8" },
  { id: "snap", name: "ช่างภาพ", who: "ภาพทุกช็อต", emoji: "📸", color: "#9fc3e6", hat: "#5a5a66" },
  { id: "cover", name: "ดีไซเนอร์", who: "ปก", emoji: "🖼", color: "#f3e08a", hat: "#ff3d7f" },
];
const ICON = { run_start: "🚀", run_end: "🏁", stage_start: "▶", stage_end: "✓", log: "💬", progress: "⏳", gate: "🚦", agent: "🛠", agent_say: "💭", agent_done: "🧾", snap: "📸", qa: "🔍", approved: "✅", render_plan: "🧩" };
const S = { series: [], slug: null, ep: null, data: null, offset: -1, events: [], stages: {}, workers: {}, running: false, timer: null, lastLiveSwap: 0, follow: true };
const EP = () => (cur()?.standalone ? "เรื่องที่ " : "EP.");

// ------------------------------------------------------------------ series + episodes
async function loadSeries() {
  S.series = await api("/api/blocky/series");
  const sel = $("#seriesSel");
  sel.innerHTML = S.series.map((s) => `<option value="${esc(s.slug)}">${esc(s.title)}</option>`).join("");
  const q = new URLSearchParams(location.hash.slice(1));
  const known = q.get("s") && S.series.some((x) => x.slug === q.get("s")), work = working();
  S.follow = !known || q.has("auto"); $("#autoChk").checked = S.follow;
  S.slug = S.follow ? (work || S.series.find((x) => x.slug === "scam-town") || S.series[0])?.slug : q.get("s");
  sel.value = S.slug || "";
  renderSide();
  const s = cur();
  const ep = (S.follow ? work?.loop.ep : +q.get("e")) || s?.episodes.at(-1)?.n;
  if (ep) selectEp(ep); else schedule();
  loopBar();
}
// the loop the page follows: one that is busy with a story, else one that is switched on
const working = () => S.series.find((s) => s.loop?.ep) || S.series.find((s) => s.loop?.on);
const byLoop = () => !!cur()?.loop?.on; // the loop runs this series: no hand controls that could get in its way
function loopBar() {
  document.querySelectorAll(".ephead .actions, #newEpBtn").forEach((x) => x.classList.toggle("hidden", byLoop()));
  const w = working(), l = w?.loop, el = $("#loopBar");
  el.classList.toggle("hidden", !w); if (!w) return;
  const name = l.ep && (w.plan.find((p) => p.n === l.ep)?.title || ""), no = `${w.standalone ? "เรื่องที่ " : "EP."}${l.ep}`;
  el.innerHTML = `<b>🔁 Autopilot</b> ${l.ep ? `กำลังทำ ${no} ${esc(name)} · <b>${esc(l.step)}</b>` : l.paused ? `พักอยู่: ${esc(l.paused)}` : "เดินอยู่ รอเวลาหรือรอคุณ"}` +
    `${l.waiting ? ` · <a class="ghost" href="/#s=${esc(w.slug)}">✋ รอคุณ ${l.waiting} เรื่อง</a>` : ""}${l.ep && !S.follow ? ` <button class="btn" id="goLive">ไปดูงานนี้</button>` : ""}`;
}
async function followLoop() {
  S.series = await api("/api/blocky/series");
  const w = working();
  if (S.follow && w?.loop.ep && (w.slug !== S.slug || w.loop.ep !== S.ep)) { S.slug = w.slug; $("#seriesSel").value = w.slug; await selectEp(w.loop.ep); }
  loopBar(); renderSide();
}
function setFollow(on) { S.follow = on; $("#autoChk").checked = on; if (S.ep) location.hash = `s=${S.slug}&e=${S.ep}${on ? "&auto" : ""}`; return followLoop(); }
const cur = () => S.series.find((s) => s.slug === S.slug);
function renderSide() {
  const s = cur(); if (!s) { $("#seriesCard").innerHTML = `<p class="muted">ยังไม่มีซีรีส์ใน blocky/series/</p>`; return; }
  $("#seriesCard").innerHTML = `<div class="series"><h2>${esc(s.title)}</h2><p>${esc(s.logline)}</p><div class="cast">` +
    Object.entries(s.cast).map(([id, c]) => `<span class="castchip"><span class="mini" style="background:${esc(c.skin)};border-top:6px solid ${esc(c.hat_color)}"></span>${esc(c.name)}</span>`).join("") + `</div></div>`;
  $("#epList").innerHTML = s.episodes.map((e) => `<div class="ep ${e.n === S.ep ? "on" : ""}" data-n="${e.n}"><b>${EP()}${e.n}</b><span class="t">${esc((e.title.split(":")[1] || e.title).trim())}</span><span class="pill s-${e.status}">${loopTH(e.status)}</span></div>`).join("") || `<p class="muted">ยังไม่มีตอน</p>`;
  const made = new Set(s.episodes.filter((e) => e.status !== "empty").map((e) => e.n));
  $("#planList").innerHTML = s.plan.map((p) => `<div class="planitem"><b>${EP()}${p.n}</b> ${esc(p.title)}${made.has(p.n) ? " ✓" : `<div class="muted">${esc(p.summary).slice(0, 110)}…</div>` + (byLoop() ? "" : `<button class="btn" data-plan="${p.n}">✨ ให้ Claude เขียน</button>`)}</div>`).join("");
}
const loopTH = (s) => (byLoop() && ["draft", "approved"].includes(s) ? "ในคิว" : statusTH(s));
function statusTH(s) { return { done: "เสร็จ", rendering: "กำลังสร้าง", writing: "กำลังเขียน", draft: "รออนุมัติ", approved: "อนุมัติแล้ว", failed: "ติดปัญหา", empty: "ว่าง" }[s] || s; }

async function selectEp(n) {
  S.ep = n; S.offset = -1; S.events = []; S.stages = {}; S.workers = {};
  location.hash = `s=${S.slug}&e=${n}${S.follow ? "&auto" : ""}`;
  $("#feed").innerHTML = "";
  renderSide();
  await refreshEp();
  await pollEvents();
  schedule();
}
async function refreshEp() {
  if (!S.ep) return;
  S.data = await api(`/api/blocky/ep?s=${encodeURIComponent(S.slug)}&e=${S.ep}`);
  const d = S.data, sc = d.script || {};
  const [series, title] = (sc.title || `${EP()}${S.ep}`).split(":");
  $("#epEyebrow").textContent = series?.trim() || "";
  $("#epTitle").textContent = (title || series || "").trim() || `${EP()}${S.ep}`;
  const tl = d.timeline;
  $("#epMeta").innerHTML = [`<span class="pill s-${d.status}">${loopTH(d.status)}</span>`, sc.lines ? `${sc.lines.length} บรรทัด` : "",
    tl ? `${tl.duration.toFixed(1)} วิ` : "", sc.hook_type ? `hook: ${esc(sc.hook_type)}` : "", d.approved ? "✅ อนุมัติบทแล้ว" : ""].filter(Boolean).join(" · ");
  const running = !!d.run?.running;
  $("#approveBtn").textContent = d.approved ? "↩ ยกเลิกอนุมัติ" : "✅ อนุมัติบท";
  for (const b of ["#checkBtn", "#approveBtn", "#buildBtn", "#stageSel"]) $(b).disabled = running || !sc.lines;
  $("#buildBtn").disabled = running || !d.approved;
  $("#stopBtn").disabled = !running;
  setLive(running);
  renderTabs();
  renderMonitor();
}
function setLive(on) { S.running = on; const l = $("#liveDot"); l.className = "live " + (on ? "on" : "off"); l.textContent = on ? "● กำลังทำงาน" : "● ว่าง"; }

// ------------------------------------------------------------------ live events
async function pollEvents() {
  if (!S.ep) return;
  const r = await api(`/api/blocky/events?s=${encodeURIComponent(S.slug)}&e=${S.ep}&since=${S.offset}`);
  const first = S.offset < 0;
  S.offset = r.offset;
  for (const ev of r.events) apply(ev, first);
  renderDesks();
  const was = S.running;
  if (r.run && !!r.run.running !== was) { await refreshEp(); if (was) { toast(r.run.ok === false ? "งานหยุด: " + (r.run.msg || "") : "เสร็จแล้ว 🎉", r.run.ok === false); loadSeriesQuiet(); } }
  else if (r.events.some((e) => ["snap", "qa", "stage_end"].includes(e.kind) || (e.kind === "log" && e.file))) refreshEp();
  if (S.running) renderMonitor();
}
async function loadSeriesQuiet() { S.series = await api("/api/blocky/series"); renderSide(); }
function schedule() { clearTimeout(S.timer); S.timer = setTimeout(async () => { try { await pollEvents(); if (Date.now() - (S.looked || 0) > 5000) { S.looked = Date.now(); await followLoop(); } } catch (e) { /* keep polling */ } schedule(); }, S.running ? 1000 : 4000); }

function apply(ev, replay) {
  const st = ev.stage;
  if (ev.kind === "run_start") {
    S.stages = {}; S.workers = {}; S.plan = ev.stages || [];
    for (const k of S.plan) S.stages[k] = { state: "wait" };
    $("#feed").innerHTML = "";
  }
  if (ev.kind === "stage_start") S.stages[st] = { state: "running", msg: ev.msg, t0: ev.t };
  if (ev.kind === "stage_end") Object.assign(S.stages[st] ||= {}, { state: ev.ok ? "done" : "failed", secs: ev.secs, msg: ev.ok ? `${ev.secs} วิ` : ev.msg });
  if (ev.kind === "progress") {
    const s = (S.stages[st] ||= { state: "running" });
    if (st === "render") { S.workers[ev.worker] = { done: ev.done, total: ev.total }; const w = Object.values(S.workers); s.done = w.reduce((a, b) => a + b.done, 0); s.total = S.renderTotal || w.reduce((a, b) => a + b.total, 0); s.msg = `เฟรม ${s.done}/${s.total}`; }
    else { s.done = ev.done; s.total = ev.total; s.msg = ev.msg; }
  }
  if (ev.kind === "render_plan") { S.renderTotal = ev.frames; S.workerCount = ev.workers; }
  if (["agent", "agent_say", "log", "snap"].includes(ev.kind) && S.stages[st]) S.stages[st].msg = ev.msg;
  if (ev.kind === "gate" && S.stages.gate) S.stages.gate.msg = ev.ok ? `ผ่าน (${ev.lines} บรรทัด)` : ev.problems[0];
  if (ev.kind === "run_end") { S.runEnd = ev; for (const k in S.stages) if (S.stages[k].state === "running") S.stages[k].state = ev.ok ? "done" : "failed"; }
  addFeed(ev);
}

function addFeed(ev) {
  if (ev.kind === "progress" && ev.stage === "render" && ev.done % 150 > 15 && ev.done !== ev.total) return; // keep the feed readable
  const desk = DESKS.find((d) => d.id === ev.stage);
  let text = ev.msg || "", cls = "";
  if (ev.kind === "run_start") { text = `เริ่มงาน: ${ev.cmd}`; cls = "stage"; }
  if (ev.kind === "stage_start") { text = `${desk ? desk.emoji + " " + desk.name : ev.stage} เริ่ม: ${ev.msg || ""}`; cls = "stage"; }
  if (ev.kind === "stage_end") { text = `${desk ? desk.name : ev.stage} ${ev.ok ? "เสร็จใน " + ev.secs + " วิ" : "ล้ม: " + ev.msg}`; cls = ev.ok ? "good" : "bad"; }
  if (ev.kind === "run_end") { text = ev.ok ? `จบงาน: ${ev.msg}` : `หยุด: ${ev.msg}`; cls = ev.ok ? "good" : "bad"; }
  if (ev.kind === "gate") { text = ev.ok ? `ผ่าน gate (${ev.lines} บรรทัด)` : "ไม่ผ่าน: " + ev.problems.join(" · "); cls = ev.ok ? "good" : "bad"; }
  if (ev.kind === "agent_say") cls = "say";
  if (ev.kind === "agent_done") text = `Claude ใช้ ${ev.turns ?? "?"} รอบ · $${(ev.cost_usd ?? 0).toFixed(3)}`;
  if (ev.kind === "qa") { text = ev.passed ? `QA ผ่าน · ${ev.duration} วิ · ${ev.lufs} LUFS` : "QA ไม่ผ่าน"; cls = ev.passed ? "good" : "bad"; }
  if (ev.kind === "approved") { text = "คุณอนุมัติบทแล้ว"; cls = "good"; }
  const li = document.createElement("li"); li.className = cls;
  const time = new Date(ev.t * 1000).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  li.innerHTML = `<span class="ic">${ICON[ev.kind] || "•"}</span><span>${esc(text)}</span><span class="tm">${time}</span>`;
  const feed = $("#feed"); feed.appendChild(li);
  while (feed.children.length > 400) feed.firstChild.remove();
  if ($("#followChk").checked) feed.scrollTop = feed.scrollHeight;
}

function renderDesks() {
  const plan = new Set(S.plan || []);
  $("#desks").innerHTML = DESKS.map((d) => {
    const s = S.stages[d.id] || {};
    const state = s.state || (plan.size && !plan.has(d.id) ? "skip" : "idle");
    const pct = s.total ? Math.round((100 * s.done) / s.total) : state === "done" ? 100 : 0;
    const label = { running: "กำลังทำ…", done: "✓ " + (s.secs ?? "") + " วิ", failed: "✗ ล้ม", wait: "รอคิว", skip: "ข้าม", idle: "ว่าง" }[state];
    const bubble = state === "running" && s.msg ? `<div class="bubble">${esc(s.msg).slice(0, 120)}</div>` : state === "failed" && s.msg ? `<div class="bubble">${esc(s.msg).slice(0, 120)}</div>` : "";
    return `<div class="desk ${state}">${bubble}<div class="bot" style="background:${d.color}"><div class="hat" style="background:${d.hat}"></div><div class="eye l"></div><div class="eye r"></div><div class="mouth"></div></div>
      <div class="name">${d.emoji} ${d.name}</div><div class="who">${d.who}</div><div class="state">${label}</div><div class="bar"><i style="width:${pct}%"></i></div></div>`;
  }).join("");
  const r = S.stages.render;
  $("#renderPct").textContent = r && r.total ? `${Math.round((100 * r.done) / r.total)}% · ${r.done}/${r.total} เฟรม` : "";
  const run = S.data?.run;
  $("#runMsg").textContent = S.running ? `กำลังรัน: ${run?.cmd || ""}` : S.runEnd ? (S.runEnd.ok ? "งานล่าสุด: สำเร็จ" : `งานล่าสุด: ${S.runEnd.msg}`) : "";
}

// ------------------------------------------------------------------ monitor (live frames → finished video)
function renderMonitor() {
  const d = S.data; if (!d) return;
  const m = $("#monitor");
  const rendering = S.running && S.stages.render?.state === "running";
  if (rendering) {
    const n = S.workerCount || d.live.length || 4;
    const now = Date.now();
    m.className = "monitor";
    m.innerHTML = Array.from({ length: n }, (_, w) => {
      const p = S.workers[w]; const pct = p ? Math.round((100 * p.done) / p.total) : 0;
      return `<div class="screen"><img src="${fileUrl(`live/w${w}.jpg`, now)}" alt="" onerror="this.style.opacity=0"><span class="lbl">นักวาด ${w + 1}</span><div class="pb"><i style="width:${pct}%"></i></div></div>`;
    }).join("");
    return;
  }
  if (d.files["draft.mp4"]) {
    m.className = "monitor single";
    m.innerHTML = `<div class="screen"><video controls playsinline preload="metadata" src="${fileUrl("draft.mp4", d.files["draft.mp4"])}" ${d.files["cover.png"] ? `poster="${fileUrl("cover.png", d.files["cover.png"])}"` : ""}></video><span class="lbl">คลิป</span></div>` +
      (d.files["cover.png"] ? `<div class="screen"><img src="${fileUrl("cover.png", d.files["cover.png"])}" alt="ปก"><span class="lbl">ปก</span></div>` : "");
    const v = m.querySelector("video"); if (v) v.ontimeupdate = () => playhead(v.currentTime);
    return;
  }
  m.className = "monitor";
  m.innerHTML = `<div class="empty">ยังไม่มีคลิป — ${byLoop() ? "Autopilot จะเรนเดอร์ให้เองเมื่อถึงขั้นนี้" : d.approved ? "กด 🎬 สร้างคลิป" : d.script ? "อ่านบทแล้วกด ✅ อนุมัติบท" : "กด ✨ สร้างตอนใหม่"}</div>`;
}

// ------------------------------------------------------------------ tabs
function renderTabs() {
  const d = S.data, sc = d.script;
  $("#tab_script").innerHTML = !sc ? `<p class="muted">ยังไม่มีบท</p>` : `<p class="muted">${esc(sc.logline || "")}</p><table class="script">` + sc.lines.map((l) =>
    `<tr><td class="id">${l.id}</td><td><span class="beat b-${l.beat}">${l.beat}</span></td><td>${esc(l.text)}${l.huss ? ` <span class="huss">ฮึส×${l.huss}</span>` : ""}${l.on_screen ? `<br><span class="os">บนจอ: ${esc(l.on_screen)}</span>` : ""}</td></tr>`).join("") + `</table>`;
  $("#tab_timeline").innerHTML = d.timeline ? `<div class="tl">${timelineSVG(d.timeline)}</div><p class="muted">แถบสี = เพลง · กล่อง = บทพูด · ขีดฟ้า = ฮึสของคุณ · ขีดชมพู = ฮึสจากลำโพง · เส้นเหลือง = ตำแหน่งคลิปที่กำลังเล่น</p>` : `<p class="muted">ยังไม่มีไทม์ไลน์ (สร้างคลิปก่อน)</p>`;
  const lines = Object.fromEntries((sc?.lines || []).map((l) => [l.id, l.text]));
  $("#tab_snaps").innerHTML = d.snaps.length ? `<div class="gallery">` + d.snaps.map((f) => { const id = f.split("_")[1]?.replace(".png", ""); return `<figure><img loading="lazy" src="${fileUrl("snaps/" + f)}" data-zoom="${fileUrl("snaps/" + f)}"><figcaption>${esc(id)} · ${esc(lines[id] || "")}</figcaption></figure>`; }).join("") + `</div>` : `<p class="muted">ยังไม่มีภาพ (รันขั้น 📸)</p>`;
  const qa = d.qa;
  $("#tab_qa").innerHTML = !qa ? `<p class="muted">ยังไม่ได้ตรวจ</p>` : `<div class="qa">` + Object.entries(qa.checks || {}).map(([k, v]) => `<div class="${v ? "ok" : "no"}">${v ? "✅" : "❌"} ${esc(k)}</div>`).join("") +
    `<div>ความยาว ${qa.duration} วิ</div><div>ความดัง ${qa.lufs} LUFS</div><div>true peak ${qa.true_peak} dB</div></div>`;
}
const MUSIC_C = { intro: "#3a2f7a", chill: "#2b4a7a", cut: "#5a2030", silence: "#1a1a22", remix: "#7a2a5a", sting: "#7a5a1a", tension: "#5a3a1a", cliff: "#2a5a4a", endcard: "#444" };
const BEAT_C = { hook: "#ff3d7f", setup: "#3dd6ff", escalate: "#ff7a1a", twist: "#b6ff3d", cliff: "#ffd23f" };
function timelineSVG(tl) {
  const W = 1200, px = (t) => 20 + (t / tl.duration) * (W - 40);
  let g = `<svg viewBox="0 0 ${W} 190" xmlns="http://www.w3.org/2000/svg" font-family="Kanit" font-size="11">`;
  for (const m of tl.music) g += `<rect x="${px(m.start)}" y="10" width="${Math.max(1, px(m.end) - px(m.start))}" height="26" fill="${MUSIC_C[m.cue] || "#333"}" rx="4"/><text x="${px(m.start) + 4}" y="27" fill="#fff">${m.cue}</text>`;
  tl.lines.forEach((l, i) => { const y = 48 + (i % 2) * 34; g += `<rect x="${px(l.start)}" y="${y}" width="${px(l.end) - px(l.start)}" height="28" rx="6" fill="${BEAT_C[l.beat]}" opacity=".9"><title>${esc(l.id)} ${esc(l.text)}</title></rect><text x="${px(l.start) + 4}" y="${y + 18}" fill="#000">${l.id}</text>`; });
  for (const h of tl.huss) g += `<line x1="${px(h.t)}" x2="${px(h.t)}" y1="${h.kind === "main" ? 120 : 140}" y2="${h.kind === "main" ? 138 : 152}" stroke="${h.kind === "main" ? "#3dd6ff" : "#ff3d7f"}" stroke-width="2"/>`;
  g += `<rect x="${px(tl.end_card)}" y="48" width="${px(tl.duration) - px(tl.end_card)}" height="62" rx="6" fill="#444"/><text x="${px(tl.end_card) + 4}" y="84" fill="#fff">end card</text>`;
  for (let s = 0; s <= tl.duration; s += 5) g += `<line x1="${px(s)}" x2="${px(s)}" y1="160" y2="166" stroke="#a59fd0"/><text x="${px(s) - 6}" y="180" fill="#a59fd0">${s}s</text>`;
  g += `<line id="ph" x1="20" x2="20" y1="6" y2="168" stroke="#ffd23f" stroke-width="2" opacity="0"/></svg>`;
  S.px = px; return g;
}
function playhead(t) { const ph = document.getElementById("ph"); if (ph && S.px) { ph.setAttribute("x1", S.px(t)); ph.setAttribute("x2", S.px(t)); ph.setAttribute("opacity", 1); } }

// ------------------------------------------------------------------ actions
async function act(name, body = {}) {
  try { await post(`/api/blocky/${name}`, { s: S.slug, e: S.ep, ...body }); toast({ check: "เริ่มตรวจ", approve: "อนุมัติแล้ว", unapprove: "ยกเลิกอนุมัติแล้ว", build: "เริ่มสร้างคลิป", stop: "สั่งหยุดแล้ว", new: "Claude เริ่มเขียน" }[name] || "ok"); }
  catch (e) { toast(e.message, true); }
  await refreshEp(); await pollEvents(); schedule(); loadSeriesQuiet();
}
$("#checkBtn").onclick = () => act("check");
$("#approveBtn").onclick = () => act(S.data?.approved ? "unapprove" : "approve");
$("#buildBtn").onclick = () => act("build");
$("#stopBtn").onclick = () => confirm("หยุดงานที่กำลังรัน?") && act("stop");
$("#stageSel").onchange = (e) => { const v = e.target.value; e.target.value = ""; if (v) act("build", { only: v }); };
$("#autoChk").onchange = (e) => setFollow(e.target.checked).catch((x) => toast(x.message, true));
$("#loopBar").onclick = (e) => e.target.id === "goLive" && setFollow(true).catch((x) => toast(x.message, true));
const byHand = () => { S.follow = false; $("#autoChk").checked = false; }; // you chose something else: stay there
$("#seriesSel").onchange = (e) => { byHand(); S.slug = e.target.value; S.ep = null; renderSide(); const last = cur()?.episodes.at(-1); if (last) selectEp(last.n); };
$("#epList").onclick = (e) => { const el = e.target.closest(".ep"); if (el) { byHand(); selectEp(+el.dataset.n).then(loopBar); } };
$("#tabs").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; for (const x of $("#tabs").children) x.classList.toggle("on", x === b); for (const t of ["script", "timeline", "snaps", "qa"]) $("#tab_" + t).classList.toggle("hidden", t !== b.dataset.t); };
document.addEventListener("click", (e) => { const z = e.target.dataset?.zoom; if (z) { const d = document.createElement("div"); d.className = "zoom"; d.innerHTML = `<img src="${z}">`; d.onclick = () => d.remove(); document.body.appendChild(d); } });
function openNew(n, idea) {
  const s = cur(); const next = Math.max(0, ...(s?.episodes || []).map((e) => e.n)) + 1;
  $("#newEp").value = n || next; $("#newIdea").value = idea || ""; $("#newDlg").showModal();
}
$("#newEpBtn").onclick = () => openNew();
$("#planList").onclick = (e) => { const b = e.target.closest("[data-plan]"); if (!b) return; const p = cur().plan.find((x) => x.n === +b.dataset.plan); openNew(p.n, `${p.title}: ${p.summary}`); };
$("#newForm").onsubmit = async (e) => {
  if (e.submitter?.value !== "go") return;
  const n = +$("#newEp").value;
  try { await post("/api/blocky/new", { s: S.slug, e: n, idea: $("#newIdea").value, model: $("#newModel").value }); toast("Claude เริ่มเขียน EP." + n); byHand(); await loadSeriesQuiet(); selectEp(n); }
  catch (err) { toast(err.message, true); }
};

renderDesks();
loadSeries().catch((e) => toast(e.message, true));
