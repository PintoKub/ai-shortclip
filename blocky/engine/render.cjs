#!/usr/bin/env node
// Frame-by-frame renderer: asks the engine for frame t = i/30, screenshots it, pipes to ffmpeg.
//   node render.cjs video   <epdir> [--workers 3]   -> out/draft.mp4 (+ mix.wav)
//   node render.cjs snap    <epdir> [t1,t2,...]     -> out/snaps/*.png (one per shot by default) + out/audit.json
//   node render.cjs cover   <epdir>                 -> out/cover.png
//   node render.cjs serve   <epdir>                 -> preview URL with audio + scrubber
const http = require("http");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { chromium } = require("playwright");

const BLOCKY = path.resolve(__dirname, "..");
const FFMPEG = process.env.FFMPEG || "ffmpeg";
// every worker is a browser with its frames, about 3 GB: memory limits them as well as processor threads
function roomFor(threads, freeBytes) { return Math.max(1, Math.min(threads, Math.floor(freeBytes / 3e9))); }

// live activity for the dashboard (blocky/pipeline/events.py format)
function emit(kind, obj = {}) {
  if (!process.env.BLOCKY_EVENTS) return;
  try { fs.appendFileSync(process.env.BLOCKY_EVENTS, JSON.stringify({ t: Date.now() / 1000, kind, ...obj }) + "\n"); } catch (e) { /* best effort */ }
}
function livePeek(dir, w, buf) { // latest frame per worker, swapped in atomically
  try { fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, `w${w}.jpg`); fs.writeFileSync(f + ".tmp", buf); fs.renameSync(f + ".tmp", f); } catch (e) { /* ignore */ }
}
const MIME = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".ttf": "font/ttf", ".wav": "audio/wav", ".png": "image/png" };

function serve() {
  return new Promise((res) => {
    const srv = http.createServer((req, out) => {
      const u = decodeURIComponent(new URL(req.url, "http://x").pathname);
      const f = path.join(BLOCKY, u);
      if (!f.startsWith(BLOCKY) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { out.writeHead(404); return out.end(); }
      out.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream" });
      fs.createReadStream(f).pipe(out);
    });
    srv.listen(+(process.env.PORT || 0), "127.0.0.1", () => res(srv));
  });
}

async function openPage(browser, port, rel) {
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => console.error("[page]", e.message));
  page.on("console", (m) => { if (m.type() === "error") console.error("[console]", m.text()); });
  await page.goto(`http://127.0.0.1:${port}/engine/index.html?ep=${encodeURIComponent(rel)}`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 });
  return page;
}

const launch = () => chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });

async function renderSegment(browser, port, rel, f0, f1, outFile, fps, w = 0, liveDir = null) {
  const page = await openPage(browser, port, rel);
  const ff = spawn(FFMPEG, ["-y", "-v", "error", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "-",
    "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p", "-r", String(fps), outFile], { stdio: ["pipe", "inherit", "inherit"] });
  const stage = await page.$("#stage");
  for (let i = f0; i < f1; i++) {
    await page.evaluate((t) => window.renderAt(t), i / fps);
    const buf = await stage.screenshot({ type: "jpeg", quality: 92 });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
    if ((i - f0) % 150 === 0) console.log(`  frames ${i}/${f1}`);
    if ((i - f0) % 15 === 0 || i === f1 - 1) {
      emit("progress", { stage: "render", worker: w, done: i - f0 + 1, total: f1 - f0, msg: `worker ${w + 1}: เฟรม ${i + 1}` });
      if (liveDir) livePeek(liveDir, w, buf);
    }
  }
  ff.stdin.end();
  await new Promise((r, j) => ff.on("close", (c) => (c ? j(new Error("ffmpeg " + c)) : r())));
  await page.close();
}

async function main() {
  const [mode, epArg, extra] = process.argv.slice(2);
  const epdir = path.resolve(epArg);
  const rel = path.relative(BLOCKY, epdir).split(path.sep).join("/");
  const out = path.join(epdir, "out");
  const tl = JSON.parse(fs.readFileSync(path.join(out, "timeline.json"), "utf8"));
  const srv = await serve();
  const port = srv.address().port;
  if (mode === "serve") {
    console.log(`preview: http://127.0.0.1:${port}/engine/index.html?ep=${encodeURIComponent(rel)}&play=1`);
    return;
  }
  const browser = await launch();
  try {
    if (mode === "video") {
      const fps = tl.fps, n = Math.ceil(tl.duration * fps);
      emit("log", { stage: "render", msg: `เริ่มเรนเดอร์ ${n} เฟรม` });
      const workers = Math.max(1, +(process.env.WORKERS || (extra && extra.replace("--workers=", "")) || roomFor(require("os").cpus().length, require("os").freemem())));
      const per = Math.ceil(n / workers);
      emit("render_plan", { stage: "render", workers, frames: n, msg: `แบ่งงานให้นักวาด ${workers} คน` });
      const segs = [];
      const t0 = process.hrtime.bigint();
      // one browser per worker: a shared browser serialises all WebGL work on one GPU process
      await Promise.all(Array.from({ length: workers }, async (_, w) => {
        const f0 = w * per, f1 = Math.min(n, f0 + per), file = path.join(out, `seg${w}.mp4`);
        segs.push(file);
        const b = w === 0 ? browser : await launch();
        try { await renderSegment(b, port, rel, f0, f1, file, fps, w, path.join(out, "live")); } finally { if (b !== browser) await b.close(); }
      }));
      fs.writeFileSync(path.join(out, "segs.txt"), segs.map((s) => `file '${s}'`).join("\n"));
      await new Promise((r, j) => spawn(FFMPEG, ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", path.join(out, "segs.txt"),
        "-i", path.join(out, "mix.wav"), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
        "-t", String(tl.duration), "-movflags", "+faststart", path.join(out, "draft.mp4")], { stdio: "inherit" })
        .on("close", (c) => (c ? j(new Error("mux " + c)) : r())));
      segs.forEach((s) => fs.unlinkSync(s)); fs.unlinkSync(path.join(out, "segs.txt"));
      emit("log", { stage: "render", msg: `draft.mp4 พร้อม (${n} เฟรม)`, file: "draft.mp4" });
      console.log(`  draft.mp4: ${n} frames in ${(Number(process.hrtime.bigint() - t0) / 1e9).toFixed(0)}s`);
    } else if (mode === "snap") {
      const dir = path.join(out, "snaps"); fs.mkdirSync(dir, { recursive: true });
      const times = extra ? extra.split(",").map((t) => [t, Number(t)])
        : [...tl.shots.map((s) => [s.line, +(s.start + (s.speech_end - s.start) * 0.6).toFixed(2)]), ["end", +(tl.end_card + 1.2).toFixed(2)]];
      const name = ([n, t]) => `${String(t.toFixed(2)).padStart(6, "0")}_${n}.png`;
      if (!extra) { // timings move when the script changes: drop pictures that no longer belong to a shot
        const keep = new Set(times.map(name));
        for (const f of fs.readdirSync(dir)) if (/^\d+\.\d+_\w+\.png$/.test(f) && !keep.has(f)) fs.unlinkSync(path.join(dir, f));
      }
      const audit = [], workers = Math.min(3, Math.max(1, require("os").cpus().length - 1), times.length);
      await Promise.all(Array.from({ length: workers }, async (_, w) => {
        const b = w === 0 ? browser : await launch();
        try {
          const page = await openPage(b, port, rel), stage = await page.$("#stage");
          for (let i = w; i < times.length; i += workers) {
            const [line, t] = times[i];
            if (!extra && line !== "end") { // geometry check early, in the middle and late in the shot
              const s = tl.shots.find((x) => x.line === line);
              for (const k of [0.25, 0.6, 0.95]) audit.push(await page.evaluate((x) => window.auditAt(x), +(s.start + (s.speech_end - s.start) * k).toFixed(3)));
            }
            await page.evaluate((x) => window.renderAt(x), t);
            const fname = name(times[i]);
            await stage.screenshot({ path: path.join(dir, fname) });
            emit("snap", { stage: "snap", file: "snaps/" + fname, line, at: t, msg: `ถ่ายช็อต ${line}` });
          }
        } finally { if (b !== browser) await b.close(); }
      }));
      if (!extra) {
        audit.sort((x, y) => x.t - y.t);
        fs.writeFileSync(path.join(out, "audit.json"), JSON.stringify(audit, null, 1));
        const bad = audit.reduce((n, a) => n + a.faults.length, 0);
        console.log(`  ${times.length} snapshots, layout audit: ${bad} faults -> ${dir}`);
      } else console.log(`  ${times.length} snapshots -> ${dir}`);
    } else if (mode === "cover") {
      const page = await openPage(browser, port, rel), stage = await page.$("#stage");
      const when = (c) => {
        const shot = tl.shots.find((s) => s.line === (c.line || "l08")) || tl.shots[0];
        return c.at !== undefined ? Math.min(shot.end - 0.05, shot.start + c.at) : ((tl.lines.find((l) => l.id === shot.line).huss || [])[0] || shot.start + 1) + 0.05;
      };
      const file = path.join(epdir, "cover.json"), plan = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
      const faults = {};
      if (plan) for (const [i, c] of plan.options.entries()) {
        faults[i + 1] = await page.evaluate(([t, o]) => window.coverAt(t, o), [when(c), c]);
        await stage.screenshot({ path: path.join(out, `cover_${i + 1}.png`) });
        emit("log", { stage: "cover", msg: `ปกแบบที่ ${i + 1}`, file: `cover_${i + 1}.png` });
      }
      if (plan) fs.copyFileSync(path.join(out, `cover_${plan.pick || 1}.png`), path.join(out, "cover.png"));
      else {
        await page.evaluate((t) => window.coverAt(t), when({ ...(tl.cover || {}), line: tl.cover_line }));
        await stage.screenshot({ path: path.join(out, "cover.png") });
      }
      fs.writeFileSync(path.join(out, "cover_audit.json"), JSON.stringify(faults, null, 1));
      emit("log", { stage: "cover", msg: "ปกพร้อม", file: "cover.png" });
      console.log("  cover.png written");
    }
  } finally {
    await browser.close(); srv.close();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
