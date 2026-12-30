// The big phone screen (shot.phone), drawn on the 2D layer. Pure function of the local time tau.
// Apps: sms, chat, call, bank, web. The text sizes are chosen to be readable on a real phone (≥ 38 px at 1080 wide).
const PI = Math.PI;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const back = (k) => { k = clamp(k); const c = 1.4; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); };
export const PHONE = { w: 640, h: 900, x: 540, y: 735 }; // centre
const seg = new Intl.Segmenter("th", { granularity: "word" });

export function wrap(g, text, max) {
  const lines = []; let cur = "";
  for (const { segment } of seg.segment(text)) {
    if (segment === "\n") { lines.push(cur); cur = ""; continue; }
    if (cur && g.measureText(cur + segment).width > max) { lines.push(cur.trimEnd()); cur = segment.trimStart(); } else cur += segment;
  }
  if (cur) lines.push(cur); return lines;
}
const rr = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
const font = (g, size, w = 700) => { g.font = `${w} ${size}px Kanit`; };
const baht = (n) => Math.round(n).toLocaleString("en-US");

export function drawPhone(g, spec, tau, speech, ringing) {
  const { w, h } = PHONE;
  const inK = back(tau / 0.32);
  const shake = ringing ? Math.sin(tau * 46) * 7 * (Math.sin(tau * 5) > -0.2 ? 1 : 0) : 0;
  g.save();
  g.translate(PHONE.x + shake + (spec.pos === "left" ? -150 : spec.pos === "right" ? 150 : 0), PHONE.y + (1 - inK) * 900);
  g.rotate(shake * 0.0022); g.translate(-w / 2, -h / 2);
  g.fillStyle = "rgba(0,0,0,.45)"; rr(g, 10, 22, w, h, 76); g.fill();
  g.fillStyle = "#101014"; rr(g, 0, 0, w, h, 76); g.fill(); g.lineWidth = 6; g.strokeStyle = "#3d3f4a"; g.stroke();
  g.save(); rr(g, 22, 22, w - 44, h - 44, 56); g.clip();
  const X = 22, W = w - 44, H = h - 44;
  ({ sms: chat, chat, call, bank, web })[spec.app](g, spec, tau, speech, X, 22, W, H);
  g.restore();
  g.fillStyle = "#101014"; rr(g, w / 2 - 90, 34, 180, 34, 17); g.fill();
  g.restore();
}

function header(g, title, X, Y, W, color, sub) {
  g.fillStyle = color; g.fillRect(X, Y, W, 172);
  g.fillStyle = "rgba(255,255,255,.95)"; g.beginPath(); g.arc(X + 78, Y + 112, 42, 0, PI * 2); g.fill();
  g.fillStyle = color; g.font = "700 50px Kanit"; g.textAlign = "center"; g.fillText([...title][0], X + 78, Y + 130);
  g.textAlign = "left"; g.fillStyle = "#fff"; font(g, 48); g.fillText(title, X + 140, Y + (sub ? 112 : 128));
  if (sub) { font(g, 32, 600); g.fillText(sub, X + 140, Y + 152); }
}
function chat(g, s, tau, speech, X, Y, W, H) {
  g.fillStyle = s.app === "sms" ? "#f4f4f7" : "#cfe3f4"; g.fillRect(X, Y, W, H);
  const n = s.msgs.length, times = s.msgs.map((m, i) => m.at !== undefined ? m.at * speech : 0.25 + (i * Math.max(0.5, speech - 0.7)) / n);
  font(g, 44, 600);
  const boxes = s.msgs.map((m) => { const ls = wrap(g, m.text, W - 190); return { ls, w: Math.max(...ls.map((l) => g.measureText(l).width)) + 60, h: ls.length * 58 + 40 }; });
  const shown = boxes.filter((_, i) => tau >= times[i]);
  let total = shown.reduce((a, b) => a + b.h + 24, 0), y = Y + 200 - Math.max(0, total - (H - 220));
  s.msgs.forEach((m, i) => {
    if (tau < times[i]) return;
    const b = boxes[i], k = back((tau - times[i]) / 0.22), me = m.from === "me", bx = me ? X + W - 26 - b.w : X + 26;
    g.save(); g.translate(me ? bx + b.w : bx, y + b.h); g.scale(k, k); g.translate(me ? -b.w : 0, -b.h);
    g.fillStyle = me ? "#7ddf7a" : "#ffffff"; g.strokeStyle = m.link ? "#e3262f" : "rgba(0,0,0,.12)"; g.lineWidth = m.link ? 7 : 3; rr(g, 0, 0, b.w, b.h, 30); g.fill(); g.stroke();
    font(g, 44, 600); g.textAlign = "left"; g.fillStyle = m.link ? "#1558d6" : "#15161c";
    b.ls.forEach((l, j) => { g.fillText(l, 30, 60 + j * 58); if (m.link) g.fillRect(30, 70 + j * 58, g.measureText(l).width, 4); });
    g.restore(); y += b.h + 24;
  });
  header(g, s.title, X, Y, W, s.app === "sms" ? "#4a4f63" : "#2a6fb0", s.sub);
}
function call(g, s, tau, speech, X, Y, W, H) {
  const gr = g.createLinearGradient(0, Y, 0, Y + H); gr.addColorStop(0, "#2b2f55"); gr.addColorStop(1, "#0f1020"); g.fillStyle = gr; g.fillRect(X, Y, W, H);
  const cx = X + W / 2; g.strokeStyle = "rgba(255,255,255,.25)"; g.lineWidth = 6;
  for (let i = 0; i < 3; i++) { const r = 110 + (((tau * 0.9 + i / 3) % 1) * 120); g.globalAlpha = 1 - (r - 110) / 120; g.beginPath(); g.arc(cx, Y + 270, r, 0, PI * 2); g.stroke(); } g.globalAlpha = 1;
  g.fillStyle = "#8d93b5"; g.beginPath(); g.arc(cx, Y + 270, 104, 0, PI * 2); g.fill(); g.fillStyle = "#2b2f55"; g.fillRect(cx - 36, Y + 212, 72, 66); g.fillRect(cx - 62, Y + 288, 124, 62);
  g.textAlign = "center"; g.fillStyle = "#fff"; font(g, 62); wrap(g, s.title, W - 70).forEach((l, i) => g.fillText(l, cx, Y + 470 + i * 70));
  g.fillStyle = "#c8cdf0"; font(g, 42, 600); g.fillText(s.sub || "กำลังโทรเข้า…", cx, Y + 590);
  const outgoing = s.sub && !s.sub.includes("เข้า"); // a call you make has only the red button
  for (const [dx, c, r] of outgoing ? [[0, "#e3262f", 2.35]] : [[-140, "#e3262f", 2.35], [140, "#2fbf5b", 0]]) { g.save(); g.translate(cx + dx, Y + 720); if (dx > 0) g.scale(1 + 0.07 * Math.sin(tau * 12), 1 + 0.07 * Math.sin(tau * 12)); g.fillStyle = c; g.beginPath(); g.arc(0, 0, 72, 0, PI * 2); g.fill(); g.rotate(r); g.strokeStyle = "#fff"; g.lineWidth = 18; g.lineCap = "round"; g.beginPath(); g.arc(18, -18, 44, PI * 0.55, PI * 0.95 + 0.35); g.stroke(); g.restore(); }
}
function bank(g, s, tau, speech, X, Y, W, H) {
  g.fillStyle = "#eef1f7"; g.fillRect(X, Y, W, H); header(g, s.title, X, Y, W, "#24508c");
  const k = clamp((tau - 0.5) / Math.max(0.6, speech * 0.65)), v = s.from + (s.to - s.from) * (1 - Math.pow(1 - k, 2)), low = s.to < s.from, cx = X + W / 2;
  g.fillStyle = "#fff"; rr(g, X + 30, Y + 210, W - 60, 290, 36); g.fill(); g.textAlign = "center"; g.fillStyle = "#6a7083"; font(g, 42, 600); g.fillText(s.label || "ยอดเงินคงเหลือ", cx, Y + 285);
  g.fillStyle = low && k > 0.02 ? "#e3262f" : "#15161c"; font(g, 108); font(g, Math.min(108, Math.floor((108 * (W - 90)) / g.measureText(baht(Math.max(s.from, s.to))).width))); g.fillText(baht(v), cx, Y + 405); font(g, 42, 600); g.fillText(s.unit || "บาท", cx, Y + 465);
  if (s.row) { if (tau < 0.5) return; const y = Y + 535; g.fillStyle = "#fff"; rr(g, X + 30, y, W - 60, 84, 22); g.fill(); g.fillStyle = "#e3262f"; font(g, 40, 600); g.fillText(s.row, cx, y + 56); return; }
  const rows = Math.min(3, 1 + Math.floor(k * 3)); if (tau > 0.5 && low) for (let i = 0; i < rows; i++) {
    const y = Y + 535 + i * 98; g.fillStyle = "#fff"; rr(g, X + 30, y, W - 60, 84, 22); g.fill(); g.textAlign = "left"; g.fillStyle = "#15161c"; font(g, 40, 600); g.fillText("โอนออก", X + 60, y + 56); g.textAlign = "right"; g.fillStyle = "#e3262f"; font(g, 42); g.fillText("-" + baht((s.from - s.to) * [0.5, 0.3, 0.2][i]), X + W - 60, y + 57); }
}
function web(g, s, tau, speech, X, Y, W, H) {
  g.fillStyle = "#ffffff"; g.fillRect(X, Y, W, H); g.fillStyle = "#e6e8ee"; g.fillRect(X, Y, W, 160);
  g.fillStyle = "#fff"; rr(g, X + 24, Y + 74, W - 48, 70, 35); g.fill(); g.strokeStyle = "#e3262f"; g.lineWidth = 5; g.stroke();
  g.textAlign = "left"; g.fillStyle = "#e3262f"; font(g, 36, 600); g.fillText("⚠ " + s.url, X + 48, Y + 121);
  g.fillStyle = "#ff7a1a"; g.fillRect(X, Y + 160, W, 110); g.textAlign = "center"; g.fillStyle = "#fff"; font(g, 52); g.fillText(s.title, X + W / 2, Y + 233);
  const n = s.fields.length, step = Math.max(0.35, (speech - 0.8) / n);
  s.fields.forEach((f, i) => {
    const y = Y + 295 + i * 134, k = clamp((tau - 0.35 - i * step) / (step * 0.8)); g.textAlign = "left"; g.fillStyle = "#444a5c"; font(g, 38, 600); g.fillText(f, X + 36, y + 34);
    g.fillStyle = "#f4f5f9"; rr(g, X + 32, y + 46, W - 64, 72, 16); g.fill(); g.strokeStyle = k > 0 && k < 1 ? "#1558d6" : "#c6cad6"; g.lineWidth = 4; g.stroke();
    g.fillStyle = "#15161c"; for (let d = 0; d < Math.floor(k * 12); d++) { g.beginPath(); g.arc(X + 66 + d * 38, y + 82, 10, 0, PI * 2); g.fill(); }
  });
  const y = Y + H - 130, p = clamp((tau - speech + 0.35) / 0.2); g.fillStyle = p > 0 ? "#b81820" : "#e3262f"; rr(g, X + 60 + p * 6, y + p * 4, W - 120 - p * 12, 96 - p * 8, 48); g.fill(); g.textAlign = "center"; g.fillStyle = "#fff"; font(g, 50); g.fillText(s.button || "ยืนยัน", X + W / 2, y + 66);
}
