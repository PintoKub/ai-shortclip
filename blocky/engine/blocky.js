// Blocky ShortClip engine: every frame is a pure function of time t (seconds).
// No Date.now, no unseeded Math.random, no requestAnimationFrame-driven state while rendering.
// API: await window.loadEpisode(epPath)  ->  window.renderAt(t)  /  window.coverAt(t)
import * as THREE from "three";

const W = 1080, H = 1920;
const PI = Math.PI;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, k) => a + (b - a) * k;
const ease = (k) => 0.5 - 0.5 * Math.cos(PI * clamp(k));
const back = (k) => { k = clamp(k); const c = 1.9; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); };
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const hash = (str) => { let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);

// ---------------------------------------------------------------- renderer / scene
const canvas = document.getElementById("gl");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 400);
scene.fog = new THREE.Fog(0x1a1642, 40, 150);

const toonRamp = (() => {
  const d = new Uint8Array([90, 170, 255]);
  const t = new THREE.DataTexture(d, 3, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t;
})();
const matCache = new Map();
function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!opts.unique && matCache.has(key)) return matCache.get(key);
  const m = new THREE.MeshToonMaterial({ color, gradientMap: toonRamp, ...opts, unique: undefined });
  delete m.unique;
  if (!opts.unique) matCache.set(key, m);
  return m;
}
const basic = (color, opts = {}) => new THREE.MeshBasicMaterial({ color, ...opts });
function box(w, h, d, m, x = 0, y = 0, z = 0, parent = scene) {
  const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); parent.add(o); return o;
}

function canvasTex(w, h, draw) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

// ---------------------------------------------------------------- sky + lights
const skyTex = canvasTex(4, 512, (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, "#0b0a2a"); gr.addColorStop(0.55, "#2a1f63"); gr.addColorStop(1, "#6a3c8f");
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
});
scene.background = skyTex;
const hemi = new THREE.HemisphereLight(0x8fa2ff, 0x2a2140, 1.6); scene.add(hemi);
const amb = new THREE.AmbientLight(0xffffff, 0.55); scene.add(amb);
const moon = new THREE.DirectionalLight(0xc8d2ff, 1.7); moon.position.set(-20, 40, 30); scene.add(moon);
const key = new THREE.DirectionalLight(0xffe2c0, 1.1); key.position.set(10, 12, 25); scene.add(key);

// ---------------------------------------------------------------- world
const world = { plazaLights: [], beams: [], speakers: [], windows: [], crowd: [] };
function buildWorld() {
  const R = rng(7);
  // ground + roads
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), mat("#2b5a3c"));
  ground.rotation.x = -PI / 2; scene.add(ground);
  const road = mat("#3a3a4a");
  box(200, 0.04, 6, road, 0, 0.02, 9);
  box(6, 0.04, 200, road, -14, 0.02, 0);
  box(80, 0.04, 6, road, -28, 0.021, -30);
  for (let x = -96; x < 100; x += 6) box(2.2, 0.05, 0.25, basic("#d8d8c8"), x, 0.045, 9);

  // ---- court (origin)
  box(14, 0.08, 11, mat("#b5552f"), 0, 0.04, -0.5);
  const line = basic("#f3efe6");
  const lineBox = (w, d, x, z) => box(w, 0.02, d, line, x, 0.09, z);
  lineBox(13.4, 0.12, 0, 4.7); lineBox(13.4, 0.12, 0, -5.7); lineBox(0.12, 10.4, 6.7, -0.5); lineBox(0.12, 10.4, -6.7, -0.5);
  lineBox(4.2, 0.12, 0, -0.2); lineBox(0.12, 5.4, 2.1, -3.0); lineBox(0.12, 5.4, -2.1, -3.0);
  const arc = new THREE.Mesh(new THREE.RingGeometry(1.9, 2.04, 40, 1, 0, PI), line);
  arc.rotation.x = -PI / 2; arc.position.set(0, 0.095, -0.3); arc.rotation.z = PI; scene.add(arc);
  // hoop
  const metal = mat("#8d93a3");
  box(0.25, 3.4, 0.25, metal, 0, 1.7, -6.0);
  box(0.18, 0.18, 1.0, metal, 0, 3.3, -5.55);
  const board = box(2.0, 1.3, 0.1, mat("#f7f7f7"), 0, 3.5, -5.1);
  box(0.7, 0.5, 0.02, basic("#d8322b"), 0, 3.3, -5.04);
  box(0.6, 0.4, 0.03, mat("#f7f7f7"), 0, 3.3, -5.03);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.04, 8, 24), mat("#ff6a1a"));
  rim.rotation.x = PI / 2; rim.position.set(0, 3.05, -4.6); scene.add(rim);
  const net = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.28, 0.5, 12, 3, true),
    new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.8 }));
  net.position.set(0, 2.78, -4.6); scene.add(net);
  // the planted clue: a tiny microphone under the rim, visible all episode
  const mic = new THREE.Group();
  const micBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.12, 4, 8), mat("#111111"));
  micBody.rotation.x = PI / 2; mic.add(micBody);
  const micHead = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 8), mat("#2a2a2a")); micHead.position.z = 0.1; mic.add(micHead);
  const micLed = new THREE.Mesh(new THREE.SphereGeometry(0.02, 6, 4), basic("#ff2020")); micLed.position.set(0.06, 0.03, -0.02); mic.add(micLed);
  mic.position.set(0, 2.92, -5.0); scene.add(mic);
  world.mic = mic; world.micLed = micLed;
  // cable: mic -> down the pole -> along the ground -> behind the bush where ch2 hides
  const path = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 2.92, -5.05), new THREE.Vector3(0, 3.0, -5.7), new THREE.Vector3(0.14, 2.6, -6.0),
    new THREE.Vector3(0.14, 0.4, -6.0), new THREE.Vector3(0.3, 0.06, -5.6), new THREE.Vector3(4, 0.06, -4.6),
    new THREE.Vector3(7.4, 0.06, -2.0), new THREE.Vector3(8.4, 0.06, 0.3), new THREE.Vector3(8.6, 0.9, 1.05)]);
  world.cableMat = new THREE.MeshBasicMaterial({ color: 0x151515 });
  world.cable = new THREE.Mesh(new THREE.TubeGeometry(path, 160, 0.025, 6), world.cableMat); scene.add(world.cable);
  world.cablePath = path;
  world.cableGlow = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), basic("#7cf7ff", { transparent: true }));
  world.cableGlow.visible = false; scene.add(world.cableGlow);
  // lamp
  box(0.22, 6.2, 0.22, metal, 6.6, 3.1, -4.6);
  box(1.4, 0.25, 0.5, metal, 6.0, 6.2, -4.6);
  box(0.9, 0.08, 0.38, basic("#ffe3a3"), 5.7, 6.06, -4.6);
  const lamp = new THREE.PointLight(0xffa860, 60, 30, 1.4); lamp.position.set(5.6, 5.8, -4.2); scene.add(lamp);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(4.2, 6, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffb070, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  cone.position.set(4.2, 3.0, -3.4); cone.rotation.z = 0.32; scene.add(cone);
  // fence (chain-link texture)
  const fenceTex = canvasTex(64, 64, (g) => {
    g.clearRect(0, 0, 64, 64); g.strokeStyle = "rgba(200,205,215,0.9)"; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(64, 64); g.moveTo(64, 0); g.lineTo(0, 64); g.stroke();
  });
  fenceTex.wrapS = fenceTex.wrapT = THREE.RepeatWrapping;
  const fence = (len, x, z, ry) => {
    const t = fenceTex.clone(); t.needsUpdate = true; t.repeat.set(len * 2.5, 3 * 2.5);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(len, 3), new THREE.MeshBasicMaterial({ map: t, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide }));
    m.position.set(x, 1.5, z); m.rotation.y = ry; scene.add(m);
    for (let k = 0; k <= len; k += 3.5) box(0.12, 3.1, 0.12, metal, x + Math.cos(ry) * (k - len / 2), 1.55, z - Math.sin(ry) * (k - len / 2));
  };
  fence(15, 0, -6.6, 0); fence(11.5, -7.5, -0.85, PI / 2); fence(11.5, 7.5, -0.85, PI / 2);
  fence(5, -5, 4.9, 0); fence(5, 5, 4.9, 0);
  // bush where ch2 hides
  for (const [x, z, s] of [[8.9, 0.4, 1.3], [9.8, 1.2, 1.1], [8.2, -0.5, 1.0]]) box(s, s * 0.9, s, mat("#2f7a3b"), x, s * 0.45, z);

  // ---- houses
  const winTex = (seed, cols, rows) => canvasTex(128, 128, (g, w, h) => {
    const r = rng(seed); g.fillStyle = "#000"; g.fillRect(0, 0, w, h);
    const cw = w / cols, ch = h / rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const lit = r() < 0.7; g.fillStyle = lit ? (r() < 0.5 ? "#ffd98a" : "#ffeec2") : "#1b1e2e";
      g.fillRect(i * cw + cw * 0.22, j * ch + ch * 0.22, cw * 0.56, ch * 0.5);
    }
  });
  const palette = ["#e8d3b4", "#9fc3e6", "#f0a6a6", "#bfe3b4", "#f3e08a", "#c9b3e8", "#f2c49b"];
  const house = (x, z, w, h, d, seed, ry = 0) => {
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; scene.add(g);
    const r = rng(seed);
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(palette[Math.floor(r() * palette.length)]));
    body.position.y = h / 2; g.add(body);
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(0.01, Math.max(w, d) * 0.75, h * 0.45, 4), mat(r() < 0.5 ? "#a8432f" : "#3d4c7a"));
    roof.position.y = h + h * 0.22; roof.rotation.y = PI / 4; roof.scale.set(w / Math.max(w, d), 1, d / Math.max(w, d)); g.add(roof);
    const tex = winTex(seed, Math.max(2, Math.round(w / 1.4)), Math.max(1, Math.round(h / 1.6)));
    for (const side of [1, -1]) {
      const wm = new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
      const p = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.92, h * 0.9), wm);
      p.position.set(0, h / 2, side * (d / 2 + 0.02)); if (side < 0) p.rotation.y = PI; g.add(p);
      world.windows.push(wm);
    }
    box(w * 0.18, h * 0.32, 0.06, mat("#5a3b2a"), w * 0.2, h * 0.16, d / 2 + 0.03, g);
  };
  let seed = 11;
  for (let x = -60; x <= 60; x += 9) { if (Math.abs(x) < 5) continue; house(x, 15.5, 6 + R() * 2, 4 + R() * 3, 5, seed++, PI); }
  for (let x = -60; x <= 60; x += 10) { if (x > -40 && x < -16) continue; house(x, -16 - R() * 3, 6 + R() * 2, 5 + R() * 4, 5, seed++); }
  for (const [x, z] of [[14, -2], [16, 3], [-22, 2], [-22, -8], [20, -10], [-46, -40], [-10, -40], [-46, -52], [-10, -52], [12, -26]])
    house(x, z, 5.5, 4 + R() * 5, 5.5, seed++, R() < 0.5 ? PI / 2 : -PI / 2);
  for (let i = 0; i < 26; i++) {
    const x = -70 + R() * 140, z = -80 + R() * 40, w = 5 + R() * 4, h = 6 + R() * 10, d = 5 + R() * 3;
    if (x > -50 && x < -6 && z > -60) continue; // keep the plaza clear
    house(x, z, w, h, d, seed++);
  }
  // blocky trees
  const tree = (x, z, s) => { box(0.4 * s, 1.6 * s, 0.4 * s, mat("#6b4428"), x, 0.8 * s, z); box(1.8 * s, 1.6 * s, 1.8 * s, mat("#2e7d46"), x, 2.2 * s, z); box(1.1 * s, 0.9 * s, 1.1 * s, mat("#3c9a55"), x, 3.3 * s, z); };
  for (const [x, z, s] of [[-9.5, 3, 1.1], [-10, -5, 1.3], [10.5, -5.5, 1.2], [12, 6, 1], [-18, 12, 1.2], [18, 12, 1.1], [-6, 12.5, 0.9], [-36, -28, 1.2], [-20, -28, 1]]) tree(x, z, s);
  // stars + moon
  const sg = new THREE.BufferGeometry(); const sp = [];
  for (let i = 0; i < 500; i++) { const a = R() * PI * 2, e = 0.15 + R() * 1.2, r = 180; sp.push(Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r); }
  sg.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3));
  scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.3, sizeAttenuation: true, fog: false })));
  const moonM = new THREE.Mesh(new THREE.SphereGeometry(7, 24, 16), basic("#fff4cf", { fog: false })); moonM.position.set(-70, 80, -150); scene.add(moonM);

  // ---- plaza (party) centred at (-28, 0, -40)
  box(30, 0.06, 22, mat("#6e6a86"), -28, 0.03, -40);
  box(14, 1.5, 6, mat("#2b2440"), -28, 0.75, -47);
  box(14.4, 0.12, 6.4, mat("#ff3d7f"), -28, 1.52, -47);
  box(14, 7, 0.4, mat("#1b1630"), -28, 4.5, -50.2);
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(10, 2),
    new THREE.MeshBasicMaterial({ map: canvasTex(1024, 205, (g, w, h) => {
      g.fillStyle = "#ff3d7f"; g.fillRect(0, 0, w, h); g.strokeStyle = "#000"; g.lineWidth = 16; g.strokeRect(0, 0, w, h);
      g.font = "700 120px Kanit"; g.textAlign = "center"; g.textBaseline = "middle"; g.lineWidth = 14; g.strokeStyle = "#000";
      g.strokeText("ปาร์ตี้คืนวันศุกร์", w / 2, h / 2 + 4); g.fillStyle = "#fff"; g.fillText("ปาร์ตี้คืนวันศุกร์", w / 2, h / 2 + 4);
    }) }));
  banner.position.set(-28, 6.6, -49.9); scene.add(banner); world.banner = banner;
  // mic stand for the mayor
  box(0.06, 1.4, 0.06, metal, -28, 2.2, -45.6); const ms = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), mat("#111")); ms.position.set(-28, 2.95, -45.55); scene.add(ms);
  // speaker towers
  for (const sx of [-37, -19]) {
    const g = new THREE.Group(); g.position.set(sx, 0, -46.5); scene.add(g);
    for (const [y, s] of [[1.6, 3.2], [4.6, 2.8]]) {
      box(3, s, 2.6, mat("#141418"), 0, y, 0, g);
      for (const [cy, r] of [[y - s * 0.18, s * 0.28], [y + s * 0.3, s * 0.13]]) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.09, 8, 28), new THREE.MeshBasicMaterial({ color: 0x3b3b48 }));
        ring.position.set(0, cy, 1.33); g.add(ring);
        const coneM = new THREE.Mesh(new THREE.CircleGeometry(r * 0.92, 28), mat("#2a2a33", { unique: true }));
        coneM.position.set(0, cy, 1.31); g.add(coneM);
        world.speakers.push({ ring, cone: coneM, base: r });
      }
    }
    world.speakerPos = world.speakerPos || []; world.speakerPos.push(new THREE.Vector3(sx, 5.2, -45));
  }
  // party lights + beams
  const colors = [0xff3d7f, 0x3dd6ff, 0xb6ff3d, 0xffd23f];
  for (let i = 0; i < 4; i++) {
    const L = new THREE.PointLight(colors[i], 90, 40, 1.3); L.position.set(-36 + i * 5.3, 7, -44); scene.add(L);
    world.plazaLights.push({ L, base: 90 });
    const beam = new THREE.Mesh(new THREE.ConeGeometry(1.3, 22, 20, 1, true),
      new THREE.MeshBasicMaterial({ color: colors[i], transparent: true, opacity: 0.12, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide }));
    beam.geometry.translate(0, -11, 0);
    const pivot = new THREE.Group(); pivot.position.set(-35 + i * 4.7, 8, -48); pivot.add(beam); scene.add(pivot);
    world.beams.push({ pivot, beam, i });
  }
  // crowd
  const cr = rng(99);
  for (let i = 0; i < 26; i++) {
    const a = makeAvatar("npc" + (100 + i), npcSpec(1000 + i));
    a.root.position.set(-35 + (i % 7) * 2.3 + cr() * 0.8, 0, -42 + Math.floor(i / 7) * 2.4 + cr() * 0.8);
    a.root.rotation.y = (cr() - 0.5) * 0.6;
    a.phase = cr() * PI * 2; world.crowd.push(a);
  }
}

// ---------------------------------------------------------------- avatars
const FACE = 256;
const faceCache = new Map();
function faceTexture(spec, mood, mouthOpen, blink) {
  const k = `${spec.skin}|${mood}|${mouthOpen}|${blink}|${spec.mustache ? 1 : 0}`;
  if (faceCache.has(k)) return faceCache.get(k);
  const t = canvasTex(FACE, FACE, (g, w, h) => {
    g.fillStyle = spec.skin; g.fillRect(0, 0, w, h);
    g.fillStyle = "#111"; g.strokeStyle = "#111"; g.lineCap = "round"; g.lineWidth = 12;
    const eyeY = 108, ex = 62;
    const eye = (x, kind) => {
      g.save();
      if (blink || kind === "closed") { g.beginPath(); g.moveTo(x - 20, eyeY); g.lineTo(x + 20, eyeY); g.stroke(); }
      else if (kind === "happy") { g.beginPath(); g.arc(x, eyeY + 8, 20, PI * 1.1, PI * 1.9); g.stroke(); }
      else if (kind === "big") { g.fillStyle = "#fff"; g.beginPath(); g.arc(x, eyeY, 30, 0, PI * 2); g.fill(); g.lineWidth = 6; g.stroke(); g.fillStyle = "#111"; g.beginPath(); g.arc(x, eyeY, 10, 0, PI * 2); g.fill(); }
      else if (kind === "half") { g.beginPath(); g.ellipse(x, eyeY + 6, 15, 10, 0, 0, PI * 2); g.fill(); g.fillStyle = spec.skin; g.fillRect(x - 24, eyeY - 18, 48, 20); g.lineWidth = 8; g.beginPath(); g.moveTo(x - 22, eyeY + 2); g.lineTo(x + 22, eyeY + 2); g.stroke(); }
      else { g.beginPath(); g.ellipse(x, eyeY, 13, 20, 0, 0, PI * 2); g.fill(); g.fillStyle = "#fff"; g.beginPath(); g.arc(x + 4, eyeY - 7, 5, 0, PI * 2); g.fill(); }
      g.restore();
    };
    const brow = (x, tilt, dy = 0) => { g.save(); g.lineWidth = 11; g.beginPath(); g.moveTo(x - 24, eyeY - 38 + dy - tilt); g.lineTo(x + 24, eyeY - 38 + dy + tilt); g.stroke(); g.restore(); };
    const E = { neutral: ["dot", 0], focus: ["dot", 10], sad: ["dot", -10], laugh: ["happy", 0], happy: ["happy", 0],
      shock: ["big", -6], tired: ["half", -6], smug: ["half", 0], shout: ["dot", 12], angry: ["dot", 14] }[mood] || ["dot", 0];
    eye(w / 2 - ex, E[0]); eye(w / 2 + ex, E[0]);
    if (mood === "smug") { brow(w / 2 - ex, -2, 6); brow(w / 2 + ex, -8, -12); }
    else if (E[1]) { brow(w / 2 - ex, E[1]); brow(w / 2 + ex, -E[1]); }
    const my = 186;
    g.lineWidth = 11;
    if (mouthOpen || mood === "shock") { g.beginPath(); g.ellipse(w / 2, my, mouthOpen ? 24 : 18, mouthOpen ? 30 : 22, 0, 0, PI * 2); g.fill(); g.fillStyle = "#c4374a"; g.beginPath(); g.ellipse(w / 2, my + 12, 12, 9, 0, 0, PI * 2); g.fill(); }
    else if (mood === "laugh" || mood === "shout") { g.beginPath(); g.moveTo(w / 2 - 46, my - 16); g.quadraticCurveTo(w / 2, my + 60, w / 2 + 46, my - 16); g.closePath(); g.fill(); g.fillStyle = "#fff"; g.fillRect(w / 2 - 34, my - 14, 68, 12); }
    else if (mood === "happy") { g.beginPath(); g.arc(w / 2, my - 22, 34, PI * 0.2, PI * 0.8); g.stroke(); }
    else if (mood === "sad") { g.beginPath(); g.arc(w / 2, my + 26, 30, PI * 1.2, PI * 1.8); g.stroke(); }
    else if (mood === "smug") { g.beginPath(); g.moveTo(w / 2 - 30, my); g.quadraticCurveTo(w / 2 + 10, my + 14, w / 2 + 38, my - 14); g.stroke(); }
    else if (mood === "tired") { g.beginPath(); g.ellipse(w / 2, my, 20, 13, 0, 0, PI * 2); g.fill(); }
    else { g.beginPath(); g.moveTo(w / 2 - 28, my); g.lineTo(w / 2 + 28, my); g.stroke(); }
    if (spec.mustache) { g.fillStyle = "#f4f4f4"; g.strokeStyle = "#222"; g.lineWidth = 4; g.beginPath(); g.ellipse(w / 2 - 34, my - 26, 40, 16, 0.2, 0, PI * 2); g.ellipse(w / 2 + 34, my - 26, 40, 16, -0.2, 0, PI * 2); g.fill(); g.stroke(); }
    if (mood === "tired") { g.fillStyle = "#8fd3ff"; g.beginPath(); g.moveTo(222, 40); g.quadraticCurveTo(240, 76, 222, 84); g.quadraticCurveTo(204, 76, 222, 40); g.fill(); }
    if (mood === "laugh" || mood === "shock") { g.fillStyle = "rgba(255,90,110,.35)"; g.beginPath(); g.arc(46, 160, 22, 0, PI * 2); g.arc(210, 160, 22, 0, PI * 2); g.fill(); }
  });
  faceCache.set(k, t); return t;
}

function npcSpec(seed) {
  const r = rng(seed);
  const pick = (a) => a[Math.floor(r() * a.length)];
  return { skin: pick(["#f2c9a0", "#d9a074", "#a86d45", "#f3d9a4", "#e8b090"]),
    shirt: pick(["#ff3d7f", "#3dd6ff", "#b6ff3d", "#ffd23f", "#ff8a3d", "#9b5cff", "#ffffff", "#1fd18b"]),
    pants: pick(["#1d1d24", "#3b5ea8", "#5a5a66", "#2c2c54"]), shoes: pick(["#111", "#f4f4f0", "#d8322b"]),
    hat: pick(["none", "none", "cap", "shades", "shades"]), hat_color: pick(["#111", "#ff3d7f", "#3dd6ff", "#ffd23f"]) };
}

const avatars = new Map();
function makeAvatar(id, spec) {
  const root = new THREE.Group(); scene.add(root);
  const s = spec.height || 1;
  const body = new THREE.Group(); body.scale.setScalar(0.72 * s); root.add(body);
  const hips = new THREE.Group(); hips.position.y = 1.0; body.add(hips);
  const limb = (w, h, d, m, x, y) => { const p = new THREE.Group(); p.position.set(x, y, 0); const mm = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); mm.position.y = -h / 2; p.add(mm); return p; };
  const legL = limb(0.5, 1.0, 0.52, mat(spec.pants), -0.26, 0); const legR = limb(0.5, 1.0, 0.52, mat(spec.pants), 0.26, 0);
  for (const L of [legL, legR]) { const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.2, 0.62), mat(spec.shoes)); shoe.position.set(0, -0.92, 0.05); L.add(shoe); hips.add(L); }
  const torso = new THREE.Group(); hips.add(torso);
  const shirtMats = Array(6).fill(mat(spec.shirt));
  if (spec.number !== undefined) {
    shirtMats[4] = new THREE.MeshToonMaterial({ gradientMap: toonRamp, map: canvasTex(128, 128, (g, w, h) => {
      g.fillStyle = spec.shirt; g.fillRect(0, 0, w, h); g.fillStyle = "#ff7a1a"; g.font = "700 84px Kanit"; g.textAlign = "center"; g.fillText(spec.number, w / 2, 96);
    }) });
  }
  const chest = new THREE.Mesh(new THREE.BoxGeometry(1.04, 1.04, 0.54), shirtMats); chest.position.y = 0.52; torso.add(chest);
  if (spec.sash) { const sash = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.35, 0.58), mat(spec.sash)); sash.position.y = 0.52; sash.rotation.z = 0.75; torso.add(sash); }
  const armM = mat(spec.skin);
  const sleeve = mat(spec.shirt);
  const arm = (x) => { const p = limb(0.46, 1.0, 0.48, armM, x, 0.98); const sl = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.36, 0.52), sleeve); sl.position.y = -0.16; p.add(sl); torso.add(p); return p; };
  const armL = arm(-0.76), armR = arm(0.76);
  const head = new THREE.Group(); head.position.y = 1.08; torso.add(head);
  const faceMat = new THREE.MeshToonMaterial({ gradientMap: toonRamp, map: faceTexture(spec, "neutral", false, false) });
  const skinM = mat(spec.skin);
  const headMesh = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.9), [skinM, skinM, skinM, skinM, faceMat, skinM]);
  headMesh.position.y = 0.47; head.add(headMesh);
  const hc = mat(spec.hat_color || "#111");
  if (spec.hat === "headband") { const b = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.16, 0.96), hc); b.position.y = 0.74; head.add(b); const tail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 0.34), hc); tail.position.set(-0.3, 0.7, -0.62); tail.rotation.x = 0.5; head.add(tail); }
  if (spec.hat === "bucket") { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.56, 0.42, 16), hc); c.position.y = 1.02; head.add(c); const br = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.82, 0.07, 20), hc); br.position.y = 0.84; head.add(br); }
  if (spec.hat === "tophat") { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.9, 16), hc); c.position.y = 1.35; head.add(c); const br = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.06, 20), hc); br.position.y = 0.93; head.add(br); const band = new THREE.Mesh(new THREE.CylinderGeometry(0.43, 0.43, 0.14, 16), mat("#d1232a")); band.position.y = 1.02; head.add(band); }
  if (spec.hat === "cap") { const c = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.22, 0.94), hc); c.position.y = 0.98; head.add(c); const v = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.05, 0.4), hc); v.position.set(0, 0.88, 0.6); head.add(v); }
  if (spec.hat === "shades") { const sh = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.16, 0.05), basic("#0b0b0b")); sh.position.set(0, 0.56, 0.47); head.add(sh); }
  let ball = null, phone = null, screen = null;
  if (spec.ball) {
    ball = new THREE.Mesh(new THREE.SphereGeometry(0.27, 20, 14), new THREE.MeshToonMaterial({ gradientMap: toonRamp, map: canvasTex(256, 128, (g, w, h) => {
      g.fillStyle = "#ff7a1a"; g.fillRect(0, 0, w, h); g.strokeStyle = "#2a1408"; g.lineWidth = 6;
      for (const x of [0, 64, 128, 192]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
      g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
    }) }));
    scene.add(ball);
  }
  if (spec.phone) {
    phone = new THREE.Group();
    const pb = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.62, 0.06), mat("#1a1a1a")); phone.add(pb);
    screen = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.56), new THREE.MeshBasicMaterial({ color: 0x8ff0ff })); screen.position.z = 0.032; phone.add(screen);
    phone.position.set(0, -0.95, 0.3); armR.add(phone);
  }
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.75, 20), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
  shadow.rotation.x = -PI / 2; shadow.position.y = 0.1; root.add(shadow);
  const a = { id, spec, root, body, hips, torso, legL, legR, armL, armR, head, faceMat, ball, phone, screen, phase: 0, lastFace: "" };
  avatars.set(id, a);
  return a;
}

function setFace(a, mood, mouthOpen, t) {
  const r = (hash(a.id) % 1000) / 1000;
  const cyc = (t + r * 3.7) % 3.7;
  const blink = cyc < 0.12 && mood !== "laugh";
  const k = mood + mouthOpen + blink;
  if (k !== a.lastFace) { a.faceMat.map = faceTexture(a.spec, mood, mouthOpen, blink); a.faceMat.needsUpdate = true; a.lastFace = k; }
}

function resetPose(a) {
  for (const p of [a.legL, a.legR, a.armL, a.armR, a.head, a.torso, a.hips]) p.rotation.set(0, 0, 0);
  a.hips.position.set(0, 1.0, 0); a.body.position.set(0, 0, 0); a.torso.position.set(0, 0, 0);
}

function headWorld(a) { const v = new THREE.Vector3(0, 0.55, 0.1); a.head.localToWorld(v); return v; }

// pose one avatar for act at local time tau (global t)
function pose(a, c, t, tau, shotDur, beatPhase) {
  resetPose(a);
  const act = c.act || "idle";
  let p = v3(c.pos);
  if (c.to) p = p.lerp(v3(c.to), ease(tau / shotDur) * 0.15 + clamp(tau / shotDur) * 0.85);
  a.root.position.copy(p);
  a.root.rotation.y = ((c.face || 0) * PI) / 180;
  const sw = Math.sin(t * 9 + a.phase);
  const breathe = Math.sin(t * 2.2 + a.phase) * 0.02;
  a.torso.scale.set(1, 1 + breathe, 1);
  if (act.startsWith("walk") || act === "run") {
    const f = act === "run" ? 14 : 8;
    const ws = Math.sin(t * f + a.phase);
    a.legL.rotation.x = ws * 0.7; a.legR.rotation.x = -ws * 0.7;
    a.armL.rotation.x = -ws * 0.6; a.armR.rotation.x = ws * 0.6;
    a.hips.position.y = 1.0 + Math.abs(Math.cos(t * f + a.phase)) * 0.06;
    if (c.to) { const d = v3(c.to).sub(v3(c.pos)); a.root.rotation.y = Math.atan2(d.x, d.z); }
    if (act === "walk_laugh") { a.torso.rotation.x = -0.25 + Math.sin(t * 16) * 0.05; a.head.rotation.x = -0.3; a.armL.rotation.x = -0.4; a.armL.rotation.z = 0.5; }
    if (act === "walk_point") { a.armR.rotation.x = -1.5; a.armR.rotation.z = 0.1; a.head.rotation.y = 0.9; a.torso.rotation.y = 0.5; a.head.rotation.x = -0.2 + Math.sin(t * 16) * 0.05; }
  } else if (act === "dribble" || act === "dribble_tired") {
    const tired = act === "dribble_tired";
    const b = bounceState(t, tired ? 0.72 : 0.5);
    a.torso.rotation.x = tired ? 0.38 + Math.sin(t * 3) * 0.05 : 0.12;
    a.hips.position.y = 1.0 - (1 - Math.sin(PI * b.p)) * (tired ? 0.05 : 0.08) - (tired ? 0.1 : 0.04);
    a.legL.rotation.x = 0.25; a.legR.rotation.x = -0.15;
    a.armR.rotation.x = -0.55 - Math.sin(PI * b.p) * 0.35; a.armR.rotation.z = 0.15;
    a.armL.rotation.x = -0.4; a.armL.rotation.z = -0.25;
    a.head.rotation.x = tired ? -0.25 : -0.1;
    if (tired) a.root.rotation.z = Math.sin(t * 2.4) * 0.05;
    if (a.ball) {
      const hand = new THREE.Vector3(0, -1.0, 0.15); a.armR.localToWorld(hand);
      const floor = 0.27;
      const y = floor + (Math.max(hand.y, floor) - floor) * Math.sin(PI * b.p);
      a.ball.position.set(hand.x, y, hand.z); a.ball.rotation.x = t * 6;
    }
  } else if (act === "hold" || act === "look_up" || act === "gasp" || act === "exhausted") {
    if (act === "hold") { a.armL.rotation.x = -1.0; a.armR.rotation.x = -1.0; a.armL.rotation.z = -0.35; a.armR.rotation.z = 0.35; a.head.rotation.x = 0.15; }
    if (act === "look_up") { a.head.rotation.x = -0.75; a.torso.rotation.x = -0.15; a.armL.rotation.x = -0.6; a.armR.rotation.x = -0.6; a.armL.rotation.z = -0.5; a.armR.rotation.z = 0.5; a.hips.position.y = 1.0 + Math.max(0, Math.sin(clamp(tau / 0.35) * PI)) * 0.25; }
    if (act === "gasp") { const h = Math.sin(t * 7); a.torso.scale.set(1 + h * 0.03, 1 + h * 0.05, 1 + h * 0.06); a.armR.rotation.x = -2.2; a.armR.rotation.z = 0.5; a.head.rotation.x = -0.1 + h * 0.06; a.armL.rotation.x = -0.3; }
    if (act === "exhausted") { a.torso.rotation.x = 0.7 + Math.sin(t * 5) * 0.05; a.armL.rotation.x = -0.9; a.armR.rotation.x = -0.9; a.legL.rotation.x = 0.35; a.legR.rotation.x = 0.35; a.hips.position.y = 0.9; a.head.rotation.x = -0.5; a.root.rotation.z = Math.sin(t * 2) * 0.03; }
    if (a.ball) {
      if (act === "exhausted") a.ball.position.set(a.root.position.x + 0.55, 0.27, a.root.position.z + 0.6);
      else { const hand = new THREE.Vector3(0.0, -0.95, 0.42); a.armR.localToWorld(hand); const handL = new THREE.Vector3(0, -0.95, 0.42); a.armL.localToWorld(handL); a.ball.position.copy(hand.add(handL).multiplyScalar(0.5)); if (act === "look_up" || act === "gasp") a.ball.position.set(a.root.position.x + 0.5, 0.27, a.root.position.z + 0.7); }
    }
  } else if (act === "dance") {
    const k = beatPhase;
    a.hips.position.y = 1.0 + Math.abs(Math.sin(PI * k)) * 0.18;
    const alt = Math.floor(k) % 2 ? 1 : -1;
    a.armL.rotation.z = -2.4 + alt * 0.35; a.armR.rotation.z = 2.4 + alt * 0.35;
    a.torso.rotation.y = Math.sin(PI * k) * 0.25; a.head.rotation.z = Math.sin(PI * k) * 0.15;
    a.legL.rotation.x = Math.sin(PI * k) * 0.3; a.legR.rotation.x = -Math.sin(PI * k) * 0.3;
  } else if (act === "laugh") {
    a.torso.rotation.x = -0.3 + Math.sin(t * 18) * 0.06; a.armL.rotation.x = -0.6; a.armR.rotation.x = -0.6; a.armL.rotation.z = -0.3; a.armR.rotation.z = 0.3; a.head.rotation.x = -0.3;
  } else if (act === "point") {
    a.armR.rotation.x = -1.55; a.head.rotation.x = -0.05;
  } else if (act === "shock") {
    const j = Math.sin(clamp(tau / 0.4) * PI); a.hips.position.y = 1.0 + j * 0.35; a.armL.rotation.z = -2.6; a.armR.rotation.z = 2.6; a.torso.rotation.x = -0.2;
  } else if (act === "announce") {
    const g = Math.sin(t * 5);
    a.armR.rotation.x = -2.6 + g * 0.25; a.armR.rotation.z = 0.2; a.armL.rotation.x = -1.2; a.armL.rotation.z = -0.6 - g * 0.3;
    a.torso.rotation.x = -0.12; a.head.rotation.x = -0.1 + g * 0.05;
  } else if (act === "phone" || act === "phone_show") {
    a.armR.rotation.x = act === "phone" ? -2.0 : -1.85; a.armR.rotation.z = act === "phone" ? 0.55 : -0.25;
    a.armL.rotation.x = -0.3; a.head.rotation.x = act === "phone" ? 0.15 : 0.0;
    a.torso.rotation.y = act === "phone" ? 0.0 : -0.1; a.hips.position.y = 1.0 + Math.sin(t * 3) * 0.015;
    if (act === "phone") a.head.rotation.y = 0.35;
  } else if (act === "hype") {
    const k = beatPhase; a.hips.position.y = 1.0 + Math.abs(Math.sin(PI * k)) * 0.12;
    a.armL.rotation.z = 2.5 ; a.armL.rotation.x = 0; a.armR.rotation.x = -1.3; a.armR.rotation.z = 0.9; a.armL.rotation.z = -0.5 - Math.abs(Math.sin(PI * k)) * 2.0;
    a.head.rotation.y = 0.5; a.torso.rotation.y = 0.3;
  } else if (act === "sit") { a.legL.rotation.x = -1.5; a.legR.rotation.x = -1.5; a.hips.position.y = 0.5; }
  else if (act === "cry") { a.head.rotation.x = 0.4; a.armL.rotation.x = -2.3; a.armR.rotation.x = -2.3; a.armL.rotation.z = 0.3; a.armR.rotation.z = -0.3; }
  else { a.armL.rotation.z = -0.08; a.armR.rotation.z = 0.08; a.head.rotation.y = Math.sin(t * 0.7 + a.phase) * 0.15; }
  if (a.ball && !["dribble", "dribble_tired", "hold", "look_up", "gasp", "exhausted"].includes(act)) {
    a.ball.position.set(a.root.position.x + 0.6, 0.27, a.root.position.z + 0.5);
  }
}

// ---------------------------------------------------------------- timeline helpers
let TL = null, CH = null, EP = "";
let bounceTimes = [];
function bounceState(t, period) {
  // ball hits the floor exactly on timeline bounce times (same list the mixer uses for the thump)
  let lo = 0, hi = bounceTimes.length - 1, i = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (bounceTimes[m] <= t) { i = m; lo = m + 1; } else hi = m - 1; }
  if (i >= 0 && i + 1 < bounceTimes.length && bounceTimes[i + 1] - bounceTimes[i] < 1.0) return { p: (t - bounceTimes[i]) / (bounceTimes[i + 1] - bounceTimes[i]) };
  if (i >= 0 && t - bounceTimes[i] < period) return { p: (t - bounceTimes[i]) / period };
  return { p: ((t / period) % 1 + 1) % 1 };
}
function shotAt(t) { let s = TL.shots[0]; for (const x of TL.shots) if (x.start <= t) s = x; return s; }
function lineOf(shot) { return TL.lines.find((l) => l.id === shot.line); }
function beatPhaseAt(t) { return (t - (TL.beat_anchor || 0)) / (TL.beat || 0.6); }
function project(v) { const p = v.clone().project(camera); return { x: (p.x + 1) / 2 * W, y: (1 - p.y) / 2 * H, vis: p.z < 1 && p.z > -1 }; }

// ---------------------------------------------------------------- per-frame world update
const puffs = [];
for (let i = 0; i < 18; i++) { const m = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false })); m.visible = false; scene.add(m); puffs.push(m); }
const drops = [];
for (let i = 0; i < 8; i++) { const m = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), basic("#8fd3ff")); m.visible = false; scene.add(m); drops.push(m); }
const invites = [];
const inviteTex = canvasTex(256, 160, (g, w, h) => {
  g.fillStyle = "#fff6e8"; g.fillRect(0, 0, w, h); g.strokeStyle = "#ff3d7f"; g.lineWidth = 14; g.strokeRect(7, 7, w - 14, h - 14);
  g.fillStyle = "#ff3d7f"; g.font = "700 64px Kanit"; g.textAlign = "center"; g.fillText("บัตรเชิญ", w / 2, 102);
});
for (let i = 0; i < 4; i++) { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 0.47), new THREE.MeshBasicMaterial({ map: inviteTex, side: THREE.DoubleSide })); m.visible = false; scene.add(m); invites.push(m); }
const glint = new THREE.Sprite(new THREE.SpriteMaterial({ map: canvasTex(128, 128, (g, w) => {
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.2, "rgba(255,240,180,.8)"); gr.addColorStop(1, "rgba(255,240,180,0)");
  g.fillStyle = gr; g.fillRect(0, 0, w, w); g.fillStyle = "#fff"; g.fillRect(60, 0, 8, 128); g.fillRect(0, 60, 128, 8);
}), transparent: true, depthWrite: false, depthTest: false }));
glint.scale.set(0.9, 0.9, 1); glint.visible = false; scene.add(glint);
let chartTex = null;

function updateWorld(t, shot) {
  const w = shot.world || {};
  const tau = t - shot.start;
  const speechDur = Math.max(0.5, shot.speech_end - shot.start);
  const bp = beatPhaseAt(t);
  const bf = Math.exp(-(((bp % 1) + 1) % 1) * (TL.beat || 0.6) / 0.13);
  let plaza = w.plaza || "on";
  let lvl = 1, flick = 0;
  if (plaza === "off" && w.plaza_off_at !== undefined) {
    const off = w.plaza_off_at * speechDur;
    if (tau < off) { plaza = "on"; }
    else if (tau < off + 0.35) { flick = Math.sin((tau - off) * 80) > 0 ? 1 : 0; plaza = "flicker"; }
  }
  const hues = [0xff3d7f, 0x3dd6ff, 0xb6ff3d, 0xffd23f];
  world.plazaLights.forEach((o, i) => {
    if (plaza === "on") { o.L.intensity = o.base * (0.6 + 0.4 * Math.sin(t * 3 + i * 1.7)); o.L.color.setHex(hues[(i + Math.floor(t * 0.8)) % 4]); }
    else if (plaza === "flicker") o.L.intensity = o.base * flick;
    else if (plaza === "huss") { o.L.intensity = o.base * (0.45 + 0.9 * bf); o.L.color.setHex(hues[(i + Math.floor(bp)) % 4]); }
    else o.L.intensity = 0;
  });
  world.beams.forEach((b) => {
    const on = plaza === "on" || plaza === "huss" || (plaza === "flicker" && flick);
    b.beam.visible = on;
    b.pivot.rotation.z = Math.sin(t * 1.3 + b.i * 1.4) * 0.6 + (plaza === "huss" ? Math.sin(PI * bp) * 0.25 : 0);
    b.pivot.rotation.x = 0.35 + Math.cos(t * 0.9 + b.i) * 0.25;
    b.beam.material.opacity = plaza === "huss" ? 0.07 + 0.14 * bf : 0.12;
  });
  // speakers pulse on every breath (huss) once they carry your sound; on beat during the party
  let pulse = 0;
  for (const h of TL.huss) { const d = t - h.t; if (d >= 0 && d < 0.4) pulse = Math.max(pulse, Math.exp(-d / 0.12)); }
  const partyPulse = (plaza === "on") ? Math.exp(-(((t / 0.6) % 1) * 0.6) / 0.12) : 0;
  const sp = (plaza === "speakers" || plaza === "huss") ? pulse : partyPulse * 0.6;
  world.speakers.forEach((s) => {
    s.cone.scale.setScalar(1 + sp * 0.12);
    s.cone.material.emissive.setHex(plaza === "speakers" ? 0x3dd6ff : 0xff3d7f).multiplyScalar(plaza === "off" ? 0 : sp * 0.8);
    s.ring.material.color.setHex(sp > 0.05 && plaza !== "off" ? (plaza === "speakers" ? 0x3dd6ff : 0xff3d7f) : 0x3b3b48);
    s.ring.material.color.multiplyScalar(0.35 + sp);
  });
  // crowd
  const crowd = w.crowd || "party";
  world.crowd.forEach((a, i) => {
    const freeze = crowd === "frozen" || (crowd === "freeze_then_dance" && tau < speechDur * 0.4);
    const c = { pos: [a.root.position.x, 0, a.root.position.z], face: (a.root.rotation.y * 180) / PI, act: freeze ? "idle" : "dance" };
    const yaw = a.root.rotation.y;
    let ph = crowd === "party" ? (t / 0.6 + a.phase * 0.1) : bp;
    pose(a, c, t, tau, 1, ph);
    a.root.rotation.y = yaw;
    if (freeze) { a.head.rotation.y = Math.sin(t * 1.5 + i) * 0.5; }
    const mood = freeze ? (crowd === "frozen" ? "shock" : "neutral") : (i % 3 === 0 ? "laugh" : "happy");
    setFace(a, mood, false, t);
  });
  // cable highlight + mic glint
  const fx = shot.fx || [];
  world.cableGlow.visible = false; world.cableMat.color.setHex(0x151515);
  if (fx.includes("cable")) {
    world.cableMat.color.setHex(0x3a3a3a);
    const k = shot.line === "l16" ? clamp(tau / speechDur) : (tau * 0.5) % 1;
    world.cableGlow.visible = true; world.cableGlow.position.copy(world.cablePath.getPointAt(ease(k)));
    world.cableGlow.scale.setScalar(1 + 0.3 * Math.sin(t * 20));
  }
  world.micLed.material.color.setHex(Math.floor(t * 2) % 2 ? 0xff2020 : 0x550000);
  glint.visible = false;
  if (fx.includes("mic_glint")) {
    const g = clamp((tau - 0.8) / 0.6);
    if (g > 0 && g < 1) { glint.visible = true; glint.position.set(0.06, 2.96, -4.92); const s = Math.sin(g * PI); glint.scale.set(1.2 * s, 1.2 * s, 1); glint.material.rotation = g * 2; }
  }
  // invitations fly past you
  invites.forEach((m, i) => {
    m.visible = false;
    if (!fx.includes("invites")) return;
    const k = clamp((tau - 0.2 - i * 0.45) / 1.1);
    if (k <= 0 || k >= 1) return;
    m.visible = true;
    m.position.set(lerp(2.6, -3.5, k), 2.0 + Math.sin(k * PI) * 0.9 + i * 0.15, lerp(0.6, -3.5, k) + i * 0.2);
    m.rotation.set(Math.sin(k * 9 + i) * 0.6, k * 4 + i, Math.cos(k * 7) * 0.4);
  });
  // phone screen
  const ch2 = avatars.get("ch2");
  if (ch2 && ch2.screen) {
    if (fx.includes("phone_chart")) {
      if (!chartTex) chartTex = canvasTex(160, 300, (g, w, h) => {
        g.fillStyle = "#151a2e"; g.fillRect(0, 0, w, h); g.fillStyle = "#ffd23f"; g.font = "700 30px Kanit"; g.textAlign = "center";
        g.fillText("อันดับ 1", w / 2, 46); g.fillStyle = "#fff"; g.font = "700 26px Kanit"; g.fillText("เพลงฮึส", w / 2, 82);
        const bars = [0.95, 0.55, 0.4, 0.25]; bars.forEach((b, i) => { g.fillStyle = i ? "#3dd6ff" : "#ff3d7f"; g.fillRect(18, 108 + i * 46, (w - 36) * b, 32); });
      });
      ch2.screen.material.map = chartTex; ch2.screen.material.color.setHex(0xffffff); ch2.screen.material.needsUpdate = true;
    } else if (ch2.screen.material.map) { ch2.screen.material.map = null; ch2.screen.material.color.setHex(0x8ff0ff); ch2.screen.material.needsUpdate = true; }
  }
}

// ---------------------------------------------------------------- 2D overlay (all values from t, no CSS animation)
const $ = (id) => document.getElementById(id);
const fx2d = $("fx2d").getContext("2d");
let subsLine = null;
function setSubs(line, t) {
  const el = $("subs");
  if (!line || t > line.end + 0.35 || t < line.start - 0.05) { el.style.opacity = 0; return; }
  if (subsLine !== line.id) { el.innerHTML = line.words.map((w, i) => `<span data-i="${i}">${w.w.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</span>`).join(""); subsLine = line.id; }
  el.style.opacity = 1;
  const k = back(clamp((t - line.start) / 0.18));
  el.style.transform = `translateY(${(1 - k) * 30}px) scale(${0.92 + 0.08 * k})`;
  const spans = el.children;
  line.words.forEach((w, i) => { const on = t >= w.s && t < w.e + 0.05; spans[i].className = on ? "on" : ""; spans[i].style.transform = on ? "scale(1.08)" : ""; });
}

function labelHTML(style, text) {
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  if (!text) return "";
  if (style === "clock") { const [a, ...rest] = text.split(" "); return `<span class="clock">${esc(a)}</span><span class="clocksub">${esc(rest.join(" "))}</span>`; }
  if (style === "place") return `<span class="place">${esc(text)}</span>`;
  if (style === "alert") return `<span class="alert">${esc(text)}</span>`;
  if (style === "quote") return `<span class="bubble">${esc(text)}</span>`;
  if (style === "name") return `<span class="namechip">${esc(text)} 👈</span>`;
  if (style === "meter") return `<span class="meter">${esc(text.replace(/\s*\d+%$/, ""))}<div class="bar"><div class="fill"></div></div></span>`;
  if (style === "chart") return `<span class="chart">📈 ${esc(text)}<div class="row"><div class="b" style="width:420px;background:#ff3d7f"></div>เพลงฮึส</div><div class="row"><div class="b" style="width:250px;background:#3dd6ff"></div>เพลงอื่น</div></span>`;
  if (style === "poster") { const [a, b] = text.split(":"); return `<span class="poster"><small>${esc(a || "")}</small>${esc((b || "").trim())}</span>`; }
  if (style === "cliff") return `<span class="cliff">${esc(text)}</span>`;
  if (style === "huss") return "";
  return `<span class="sticker">${esc(text)}</span>`;
}
let labelKey = "";
function setLabel(shot, line, t) {
  const el = $("label");
  const style = shot.text_style || "pop";
  if (style === "title" || !line.on_screen || t > TL.end_card) { el.style.opacity = 0; return; }
  const key = shot.line + style;
  if (key !== labelKey) { el.innerHTML = labelHTML(style, line.on_screen); labelKey = key; }
  const tau = t - shot.start - 0.12;
  const k = back(clamp(tau / 0.3));
  let x = 540, y = 330, rot = 0, sc = 0.4 + 0.6 * k;
  if (style === "quote") {
    const npc = avatars.get("npc3") || avatars.get("npc1");
    if (npc) { const p = project(headWorld(npc)); x = clamp(p.x + 120, 330, 760); y = clamp(p.y - 240, 220, 900); }
  }
  if (style === "name") { const c = avatars.get("ch2"); if (c) { const p = project(headWorld(c)); x = clamp(p.x - 250, 260, 820); y = clamp(p.y - 80, 220, 1100); } }
  if (style === "alert") { rot = Math.sin(t * 30) * (tau < 0.5 ? 2 : 0); y = 300; }
  if (style === "cliff") { y = 420; rot = Math.sin(t * 14) * 1.5; sc *= 1 + Math.sin(t * 6) * 0.03; }
  if (style === "clock") { y = 360; }
  if (style === "meter") { const f = el.querySelector(".fill"); if (f) { const pct = lerp(34, 3, clamp(tau / 2.4)); f.style.width = pct + "%"; f.style.opacity = pct < 8 ? (Math.floor(t * 6) % 2 ? 1 : 0.35) : 1; } }
  el.style.opacity = clamp(tau / 0.08);
  el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${rot}deg) scale(${sc})`;
}

function setTitle(t) {
  const el = $("title");
  const s0 = TL.shots[0];
  if (t > s0.end + 0.1) { el.style.opacity = 0; return; }
  const k1 = back(clamp((t - 0.05) / 0.35)), k2 = back(clamp((t - 0.45) / 0.35));
  el.style.opacity = 1;
  el.querySelector(".t1").style.transform = `scale(${0.3 + 0.7 * k1}) rotate(${(1 - k1) * -8}deg)`;
  el.querySelector(".t2").style.transform = `translateY(${(1 - k2) * 80}px)`;
  el.querySelector(".t2").style.opacity = clamp((t - 0.45) / 0.1);
  const out = clamp((t - (s0.end - 0.2)) / 0.25);
  el.style.transform = `translateY(${-out * 300}px)`; el.style.opacity = 1 - out;
}

// "ฮึส!" bursts: from your head when you breathe, from the speakers when the town plays you
const hussEls = [];
function setHuss(t, shot) {
  const layer = $("hussLayer");
  const style = shot.text_style;
  const ch1 = (shot.cast || []).some((c) => c.id === "ch1") ? avatars.get("ch1") : null;
  const inPlaza = (shot.world || {}).plaza === "speakers" || (shot.world || {}).plaza === "huss";
  const active = TL.huss.filter((h) => t >= h.t && t < h.t + 0.6 && h.t >= shot.start - 0.01);
  while (hussEls.length < active.length) { const d = document.createElement("div"); d.className = "huss"; d.textContent = "ฮึส!"; layer.appendChild(d); hussEls.push(d); }
  hussEls.forEach((d, i) => {
    const h = active[i];
    if (!h) { d.style.display = "none"; return; }
    let src = null;
    if (h.kind === "main" && ch1) src = project(headWorld(ch1));
    else if (h.kind === "speaker" && inPlaza && world.speakerPos) {
      const idx = Math.round((h.t - TL.beat_anchor) / TL.beat) % 2;
      src = project(world.speakerPos[Math.abs(idx)]);
    } else if (h.kind === "speaker" && ch1) src = project(headWorld(ch1));
    if (!src) { d.style.display = "none"; return; }
    const r = rng(Math.round(h.t * 1000));
    const age = t - h.t, k = back(clamp(age / 0.12));
    const side = r() < 0.5 ? -1 : 1;
    const big = h.kind === "main" ? 1 : 0.7;
    const x = clamp(src.x + side * (150 + r() * 80), 150, 930), y = clamp(src.y - 80 - age * 160 - r() * 60, 160, 1150);
    d.style.display = "block";
    d.style.fontSize = (style === "huss" ? 132 : 104) * big + "px";
    d.style.opacity = 1 - clamp((age - 0.4) / 0.2);
    d.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${(r() - 0.5) * 24}deg) scale(${k})`;
  });
  // 3D breath puffs from the mouth
  puffs.forEach((p) => (p.visible = false));
  if (ch1) {
    let n = 0;
    const mouth = new THREE.Vector3(0, 0.3, 0.55); ch1.head.localToWorld(mouth);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(ch1.root.quaternion);
    for (const h of TL.huss) {
      const age = t - h.t; if (age < 0 || age > 0.7 || h.t < shot.start) continue;
      for (let j = 0; j < 3 && n < puffs.length; j++, n++) {
        const p = puffs[n]; const r = rng(Math.round(h.t * 1000) + j);
        const side = new THREE.Vector3(1, 0, 0).applyQuaternion(ch1.root.quaternion).multiplyScalar((j - 1) * 0.25 + (r() - 0.5) * 0.15);
        p.visible = true; p.position.copy(mouth).addScaledVector(fwd, 0.25 + age * (1.2 + j * 0.4)).add(side.multiplyScalar(1 + age * 2)).add(new THREE.Vector3(0, -0.12 + age * 0.25, 0));
        p.scale.setScalar(0.3 + age * 1.3); p.material.opacity = 0.6 * (1 - age / 0.7);
      }
    }
  }
}

function setEnd(t) {
  const el = $("end");
  if (t < TL.end_card) { el.style.opacity = 0; return; }
  const tau = t - TL.end_card;
  el.style.opacity = clamp(tau / 0.25);
  const k = back(clamp(tau / 0.4));
  el.querySelector(".e1").style.transform = `scale(${0.4 + 0.6 * k})`;
  el.querySelector(".btn").style.transform = `scale(${1 + 0.06 * Math.sin(tau * 9)})`;
}

function draw2d(t, shot) {
  fx2d.clearRect(0, 0, W, H);
  const tau = t - shot.start;
  const style = shot.text_style;
  if (style === "alert" || (shot.fx || []).includes("zoom_lines") || style === "cliff") {
    const r = rng(Math.floor(t * 12) + 5);
    fx2d.save(); fx2d.translate(W / 2, H * 0.42); fx2d.fillStyle = "rgba(255,255,255,0.10)";
    for (let i = 0; i < 46; i++) { const a = r() * PI * 2, w = 0.01 + r() * 0.02, r0 = 520 + r() * 200; fx2d.beginPath(); fx2d.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); fx2d.lineTo(Math.cos(a - w) * 1500, Math.sin(a - w) * 1500); fx2d.lineTo(Math.cos(a + w) * 1500, Math.sin(a + w) * 1500); fx2d.fill(); }
    fx2d.restore();
  }
  if ((shot.fx || []).includes("no_voice")) {
    const ch1 = avatars.get("ch1"); if (ch1) {
      const p = project(headWorld(ch1)); const k = clamp((tau - 1.2) / 0.3);
      if (k > 0) { fx2d.save(); fx2d.globalAlpha = k; fx2d.fillStyle = "#fff"; fx2d.strokeStyle = "#000"; fx2d.lineWidth = 10;
        fx2d.beginPath(); fx2d.ellipse(p.x + 230, p.y - 220, 150, 95, 0, 0, PI * 2); fx2d.fill(); fx2d.stroke();
        fx2d.fillStyle = "#111"; fx2d.font = "700 110px Kanit"; fx2d.textAlign = "center"; fx2d.fillText(".".repeat(1 + Math.floor((tau * 3) % 3)), p.x + 230, p.y - 200); fx2d.restore(); }
    }
  }
}

// ---------------------------------------------------------------- camera
function setCamera(t, shot) {
  const c = shot.cam;
  // move_time: fraction of the shot the camera move takes (then it holds)
  const k = ease(clamp((t - shot.start) / Math.max(0.3, (shot.end - shot.start) * (c.move_time || 1))));
  const from = v3(c.from).lerp(v3(c.from2 || c.from), k);
  const look = v3(c.look).lerp(v3(c.look2 || c.look), k);
  const sh = (shot.shake || 0) * Math.exp(-(t - shot.start) * 1.2) + 0.012;
  from.x += (Math.sin(t * 13.1) + Math.sin(t * 7.3)) * 0.05 * sh * 4;
  from.y += (Math.sin(t * 11.7) + Math.cos(t * 5.1)) * 0.05 * sh * 4;
  camera.position.copy(from);
  camera.fov = c.fov || 50; camera.updateProjectionMatrix();
  camera.lookAt(look);
}

// ---------------------------------------------------------------- main entry points
function frame(t, shot) {
  const line = lineOf(shot);
  const tau = t - shot.start;
  const dur = Math.max(0.5, shot.end - shot.start);
  const inCast = new Set((shot.cast || []).map((c) => c.id));
  for (const [id, a] of avatars) {
    if (id.startsWith("npc1") && id.length === 6) continue; // crowd handled in updateWorld
    if (world.crowd.includes(a)) continue;
    a.root.visible = inCast.has(id); if (a.ball) a.ball.visible = inCast.has(id);
  }
  for (const c of shot.cast || []) {
    let a = avatars.get(c.id);
    if (!a) a = makeAvatar(c.id, CH.cast?.[c.id] || npcSpec(hash(c.id)));
    a.root.visible = true; if (a.ball) a.ball.visible = true;
    pose(a, c, t, tau, dur, beatPhaseAt(t));
    let mouth = false;
    if (c.id === "ch1") for (const h of TL.huss) if (h.kind === "main" && t >= h.t && t < h.t + 0.16) mouth = true;
    if (c.act === "gasp") mouth = Math.sin(t * 7) > 0;
    setFace(a, c.mood || "neutral", mouth, t);
  }
  // sweat
  drops.forEach((d) => (d.visible = false));
  if ((shot.fx || []).includes("sweat")) {
    const a = avatars.get("ch1");
    drops.forEach((d, i) => { const ph = ((tau + i * 0.17) % 0.9) / 0.9; const hw = headWorld(a); d.visible = true; d.position.set(hw.x + (i % 2 ? 0.42 : -0.42), hw.y + 0.25 - ph * 1.4, hw.z + 0.2); d.scale.setScalar(1 - ph * 0.5); });
  }
  setCamera(t, shot);
  updateWorld(t, shot);
  renderer.render(scene, camera);
  setTitle(t); setLabel(shot, line, t); setHuss(t, shot); setEnd(t); draw2d(t, shot);
  const cur = TL.lines.find((l) => t >= l.start - 0.05 && t <= l.end + 0.35) || null;
  setSubs(t < TL.end_card ? cur : null, t);
  const fl = $("flash");
  fl.style.opacity = shot.text_style === "alert" ? clamp(1 - tau / 0.12) * 0.7 : (tau < 0.05 && shot.line !== TL.shots[0].line && shot.cam.from[1] > 10 ? 0.25 : 0);
}

window.renderAt = (t) => { const shot = shotAt(t); frame(t, shot); return true; };
window.coverAt = (t) => {
  window.renderAt(t);
  $("subs").style.opacity = 0; $("label").style.opacity = 0; $("end").style.opacity = 0; $("title").style.opacity = 0; $("badge").style.opacity = 0;
  const lines = CH.cover_text || [TL.title];
  const c = $("cover"); c.style.display = "block";
  c.querySelector(".c1").innerHTML = lines.map((s, i) => (i === lines.length - 1 ? `<b>${s}</b>` : s)).join("<br>");
  c.querySelector(".namechip").textContent = TL.title.split(":")[0].trim();
  return true;
};

window.loadEpisode = async (ep) => {
  EP = ep.replace(/\/$/, "");
  TL = await (await fetch(`../${EP}/out/timeline.json`)).json();
  CH = await (await fetch(`../${EP}/../channel.json`)).json().catch(() => ({}));
  await document.fonts.load('700 60px "Kanit"'); await document.fonts.load('600 60px "Kanit"');
  bounceTimes = TL.bounces.map((b) => b.t);
  buildWorld();
  for (const [id, spec] of Object.entries(CH.cast || {})) makeAvatar(id, spec);
  $("badge").textContent = CH.channel || "";
  const [t1, ...t2] = TL.title.split(/\s+(?=EP\.)/);
  $("title").querySelector(".t1").textContent = t1.trim();
  $("title").querySelector(".t2").textContent = t2.join(" ").trim();
  window.__duration = TL.duration;
  window.renderAt(0);
  return { duration: TL.duration, fps: TL.fps };
};

// preview: ?ep=series/x/ep1&play=1  (only here is rAF used, and only to pick t from the audio clock)
const qs = new URLSearchParams(location.search);
if (qs.get("ep")) {
  window.loadEpisode(qs.get("ep")).then(() => {
    window.__ready = true;
    if (qs.get("play")) {
      const ctl = $("controls"); ctl.style.display = "block";
      document.body.style.overflow = "auto";
      const aud = $("aud"); aud.src = `../${EP}/out/mix.wav`;
      const scrub = $("scrub"); scrub.max = TL.duration;
      scrub.oninput = () => { aud.currentTime = +scrub.value; window.renderAt(+scrub.value); };
      $("play").onclick = () => (aud.paused ? aud.play() : aud.pause());
      const loop = () => { if (!aud.paused) { window.renderAt(aud.currentTime); scrub.value = aud.currentTime; $("tval").textContent = aud.currentTime.toFixed(2); } requestAnimationFrame(loop); };
      loop();
    }
  });
}
