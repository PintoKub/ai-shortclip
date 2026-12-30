// Live progress inside the Autopilot page: every story, every agent, frames while they are drawn.
// Uses $, esc, call, EP, D and slug from flow.js.
const Live = (() => {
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

const S = { ep: null, agent: "", hand: false, data: null, offset: -1, stages: {}, workers: {}, feed: [], tab: "", running: false, busy: false, plan: [] };
const fileUrl = (f, v) => `/api/blocky/file?s=${encodeURIComponent(slug)}&e=${S.ep}&f=${encodeURIComponent(f)}${v ? "&v=" + v : ""}`;
const set = (id, html) => { const el = $(id); if (el && el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; } }; // no flicker, no lost focus
const STEPS = [["write", "บท"], ["build", "สร้างคลิป"], ["package", "ชื่อและปก"], ["ok_clip", "คุณตรวจ"], ["publish", "อัป YouTube"], ["live", "เผยแพร่"], ["measure", "วัดผล"]];
const ORDER = ["plan", "research", "write", "ok_script", "build", "package", "ok_clip", "publish", "live", "measure", "done"];
const HEAD = { running: "กำลังทำ", human: "รอคุณ", stuck: "ติดปัญหา", timer: "รอเวลา", ready: "ในคิว", done: "จบแล้ว" };

// ---------------------------------------------------------------- every story
function stories() {
  return D.episodes.map((e) => {
    const at = ORDER.indexOf(e.node), state = e.skipped ? "ข้าม" : HEAD[e.status] || e.status;
    const step = STEPS.find(([k]) => ORDER.indexOf(k) >= at), finished = STEPS.filter(([k]) => ORDER.indexOf(k) < at).length;
    const dots = STEPS.map(([k, name]) => { const i = ORDER.indexOf(k); return `<i class="${i < at ? "ok" : step && k === step[0] && !e.skipped ? "at " + e.status : ""}" title="${name}"></i>`; }).join("");
    return `<button class="story ${e.status}" data-story="${e.n}" aria-pressed="${e.n === S.ep}"><b>${EP()}${e.n} ${esc(e.title)}</b><span class="dots" role="img" aria-label="ผ่านแล้ว ${finished} จาก ${STEPS.length} ขั้น">${dots}</span>
      <span class="muted">${state}${step && !e.skipped ? " · " + step[1] : ""}${e.status === "running" && e.started ? ` · ${Math.max(0, Math.round((D.now - e.started) / 60))} นาที` : ""}</span></button>`;
  }).join("") || `<p class="muted">ยังไม่มีเรื่องในวงจร</p>`;
}

// ---------------------------------------------------------------- every agent
function apply(ev) {
  const st = ev.stage;
  if (ev.kind === "run_start") {
    S.stages = {}; S.workers = {}; S.plan = ev.stages || [];
    for (const k of S.plan) S.stages[k] = { state: "wait" };
    S.feed = [];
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
  if (ev.kind === "agent_done") text = `ทำเสร็จ ${ev.turns ?? "?"} รอบ · ราว $${(ev.cost_usd ?? 0).toFixed(2)}`;
  if (ev.kind === "qa") { text = ev.passed ? `QA ผ่าน · ${ev.duration} วิ · ${ev.lufs} LUFS` : "QA ไม่ผ่าน"; cls = ev.passed ? "good" : "bad"; }
  if (ev.kind === "approved") { text = "คุณอนุมัติบทแล้ว"; cls = "good"; }
  if (ev.kind === "render_plan") text = `แบ่งงาน ${ev.workers} ส่วน รวม ${ev.frames} เฟรม`;
  if (ev.kind === "progress" && !text) text = ev.stage === "render" ? `นักวาด ${ev.worker + 1}: ${ev.done}/${ev.total} เฟรม` : `${ev.done}/${ev.total}`;
  if (!text) return;
  S.feed.push({ stage: ev.stage || "", cls, text, icon: ICON[ev.kind] || "•", t: ev.t, cost: ev.kind === "agent_done" ? ev.cost_usd || 0 : 0 });
  if (S.feed.length > 500) S.feed.shift();
}
function desks() {
  const plan = new Set(S.plan || []);
  return DESKS.map((d) => {
    const s = S.stages[d.id] || {}, state = s.state || (plan.size && !plan.has(d.id) ? "skip" : "idle");
    const p = s.total ? Math.round((100 * s.done) / s.total) : state === "done" ? 100 : 0;
    const label = { running: s.total ? `กำลังทำ ${p}%` : "กำลังทำ…", done: "✓ " + (s.secs ?? "") + " วิ", failed: "✗ ล้ม", wait: "รอคิว", skip: "ไม่ใช้รอบนี้", idle: "ว่าง" }[state];
    const bubble = ["running", "failed"].includes(state) && s.msg ? `<div class="bubble">${esc(s.msg).slice(0, 90)}</div>` : "";
    return `<button class="desk ${state}" data-agent="${d.id}" aria-pressed="${S.agent === d.id}">${bubble}<div class="bot" style="background:${d.color}"><div class="hat" style="background:${d.hat}"></div><div class="eye l"></div><div class="eye r"></div><div class="mouth"></div></div>
      <div class="name">${d.emoji} ${d.name}</div><div class="who">${d.who}</div><div class="state">${label}</div><div class="bar"><i style="width:${p}%"></i></div></button>`;
  }).join("");
}
function feed() {
  const d = DESKS.find((x) => x.id === S.agent), s = d && (S.stages[d.id] || {}), rows = S.feed.filter((f) => !d || f.stage === d.id), usd = rows.reduce((a, f) => a + f.cost, 0);
  const st = d && { running: "กำลังทำ", done: `เสร็จใน ${s.secs ?? "?"} วิ`, failed: "ล้ม", wait: "รอคิว" }[s.state];
  set("#feedHead", `<h3>📜 ${d ? `${d.emoji} ${d.name}` : "ทุกเอเจนต์"}</h3><span class="muted">${d ? `${st || "ไม่มีงานในรอบนี้"}${s.total ? ` · ${s.done}/${s.total}` : ""}${usd ? ` · ราว $${usd.toFixed(2)}` : ""}` : "กดที่เอเจนต์เพื่อดูทีละตัว"}</span>${d ? `<button class="btn" data-agent="">ดูทั้งหมด</button>` : ""}`);
  const el = $("#feed"), low = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  set("#feed", rows.slice(-250).map((f) => `<li class="${f.cls}"><span class="ic">${f.icon}</span><span>${esc(f.text)}</span><span class="tm">${new Date(f.t * 1000).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span></li>`).join("") || `<li><span></span><span class="muted">ยังไม่มีบันทึก${d ? "ของเอเจนต์นี้ในรอบล่าสุด" : ""}</span></li>`);
  if (low) el.scrollTop = el.scrollHeight; // follow, unless you scrolled up to read
}

// ---------------------------------------------------------------- frames while drawing, then the clip
function monitor() {
  const d = S.data, m = $("#monitor"); if (!d) return;
  const r = S.stages.render;
  if (S.running && r?.state === "running") {
    const n = S.workerCount || d.live.length || 4; m.className = "monitor"; delete m.dataset.h;
    m.innerHTML = Array.from({ length: n }, (_, w) => { const p = S.workers[w]; return `<div class="screen"><img src="${fileUrl(`live/w${w}.jpg`, Date.now())}" alt="" onerror="this.style.opacity=0"><span class="lbl">นักวาด ${w + 1}</span><div class="pb"><i style="width:${p ? Math.round((100 * p.done) / p.total) : 0}%"></i></div></div>`; }).join("");
  } else if ([...m.querySelectorAll("video")].some((v) => !v.paused)) return;
  else if (d.files["draft.mp4"]) {
    m.className = "monitor single"; const c = d.files["cover.png"] && fileUrl("cover.png", d.files["cover.png"]);
    set("#monitor", `<div class="screen"><video controls playsinline preload="none" src="${fileUrl("draft.mp4", d.files["draft.mp4"])}" ${c ? `poster="${c}"` : ""}></video><span class="lbl">คลิป</span></div>${c ? `<div class="screen"><img src="${c}" alt="ปก"><span class="lbl">ปก</span></div>` : ""}`);
  } else { m.className = "monitor"; set("#monitor", `<div class="empty">ยังไม่มีคลิป จะเห็นภาพสดเมื่อถึงขั้นนักวาด</div>`); }
}
function details() {
  const d = S.data, sc = d?.script, qa = d?.qa, text = Object.fromEntries((sc?.lines || []).map((l) => [l.id, l.text]));
  const tab = (k, name) => `<button data-tab="${k}" class="${S.tab === k ? "on" : ""}" aria-pressed="${S.tab === k}">${name}</button>`;
  const body = !d || !S.tab ? "" : S.tab === "script" ? (sc?.lines ? `<table class="script">${sc.lines.map((l) => `<tr><td class="id">${esc(l.id)}</td><td><span class="beat b-${esc(l.beat)}">${esc(l.beat)}</span></td><td>${esc(l.text)}${l.on_screen ? `<br><span class="os">บนจอ: ${esc(l.on_screen)}</span>` : ""}</td></tr>`).join("")}</table>` : `<p class="muted">ยังไม่มีบท</p>`)
    : S.tab === "snaps" ? (d.snaps.length ? `<div class="gallery">${d.snaps.map((f) => { const id = f.split("_")[1]?.replace(".png", ""); return `<figure><a href="${fileUrl("snaps/" + f)}" target="_blank" rel="noopener"><img loading="lazy" alt="ช็อต ${esc(id)}" src="${fileUrl("snaps/" + f)}"></a><figcaption>${esc(id)} · ${esc(text[id] || "")}</figcaption></figure>`; }).join("")}</div>` : `<p class="muted">ยังไม่มีภาพ</p>`)
    : qa ? `<div class="qa">${Object.entries(qa.checks || {}).map(([k, v]) => `<div class="${v ? "ok" : "no"}">${v ? "✅" : "❌"} ${esc(k)}</div>`).join("")}<div>ความยาว ${esc(qa.duration)} วิ</div><div>ความดัง ${esc(qa.lufs)} LUFS</div></div>` : `<p class="muted">ยังไม่ได้ตรวจ</p>`;
  set("#more", `<nav class="tabs">${tab("script", "📜 บท")}${tab("snaps", "📸 ภาพทุกช็อต")}${tab("qa", "🔍 ผลตรวจ")}</nav>${body}`);
}

// ---------------------------------------------------------------- choose and refresh
async function load() { S.data = S.ep ? await call(`/api/blocky/ep?s=${encodeURIComponent(slug)}&e=${S.ep}`) : null; }
async function open(n) {
  Object.assign(S, { ep: n, data: null, offset: -1, stages: {}, workers: {}, feed: [], plan: [], runEnd: null, workerCount: 0, renderTotal: 0 });
  if (n) { await load(); await events(); }
}
async function events() {
  const ep = S.ep, r = await call(`/api/blocky/events?s=${encodeURIComponent(slug)}&e=${ep}&since=${S.offset}`);
  if (ep !== S.ep) return; // you chose another story meanwhile
  const was = S.running; S.offset = r.offset; S.running = !!r.run?.running; r.events.forEach(apply);
  if (was !== S.running || r.events.some((e) => ["snap", "qa", "stage_end"].includes(e.kind))) await load();
}
function draw() {
  if (!D) return;
  const e = D.episodes.find((x) => x.n === S.ep), r = S.stages.render;
  set("#stories", stories());
  set("#liveHead", e ? `<h2>${EP()}${e.n} ${esc(e.title)}</h2><span class="muted">${S.running ? "● กำลังทำงาน" : S.runEnd ? (S.runEnd.ok ? "รอบล่าสุดเสร็จแล้ว" : "รอบล่าสุดหยุด: " + esc(S.runEnd.msg)) : ""}${S.running && r?.total ? ` · วาด ${Math.round((100 * r.done) / r.total)}% (${r.done}/${r.total} เฟรม)` : ""}</span>` : "");
  set("#desks", desks()); feed(); monitor(); details();
}
async function tick() {
  if (S.busy || !D) return; S.busy = true;
  try {
    const now = D.running && D.episodes.find((e) => e.status === "running"), best = now || D.episodes.find((e) => e.status === "human") || D.episodes.at(-1);
    if (S.slug !== slug) { S.slug = slug; S.hand = false; S.agent = ""; await open(best?.n ?? null); }
    else if (!S.hand && now && now.n !== S.ep) await open(now.n); // follow the loop until you choose a story yourself
    else if (S.ep) await events(); else if (best) await open(best.n);
    $("#followBtn").classList.toggle("hidden", !(S.hand && now && now.n !== S.ep)); draw();
  } finally { S.busy = false; }
}
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-story],[data-agent],[data-tab],#followBtn"); if (!b) return;
  try {
    if (b.id === "followBtn") { S.hand = false; await tick(); }
    else if (b.dataset.story) { S.hand = true; await open(+b.dataset.story); }
    else if (b.dataset.tab) S.tab = S.tab === b.dataset.tab ? "" : b.dataset.tab;
    else { S.agent = S.agent === b.dataset.agent ? "" : b.dataset.agent; $("#feed").scrollTop = 1e9; }
    draw();
  } catch (e) { toast(e.message, true); }
});
(function loop() { setTimeout(async () => { if (!document.hidden) try { await tick(); } catch (e) { /* the next round tries again */ } loop(); }, S.running ? 1000 : 3000); })();
return { tick, open };
})();
