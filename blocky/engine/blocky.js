// Blocky ShortClip engine: every frame is a pure function of time t (seconds).
// No Date.now, no unseeded Math.random, no requestAnimationFrame-driven state while rendering.
// API: await window.loadEpisode(epPath)  ->  window.renderAt(t)  /  window.coverAt(t)
import * as THREE from "three";
import { buildSets } from "./sets.js";
import { propFactory } from "./props.js";
import { drawPhone, PHONE } from "./phone.js";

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
const skyOf = (stops) => canvasTex(4, 512, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); stops.forEach((c, i) => gr.addColorStop(i / (stops.length - 1), c)); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
const LIGHT = {
  night: { sky: skyTex, fog: 0x1a1642, hemi: [0x8fa2ff, 0x2a2140, 1.6], amb: 0.55, moon: [0xc8d2ff, 1.7], key: [0xffe2c0, 1.1] },
  day: { sky: skyOf(["#2f9df0", "#8fd6ff", "#e8f8ff"]), fog: 0xc4e6fa, hemi: [0xcfe6ff, 0x7a8a5a, 0.95], amb: 0.34, moon: [0xfff0cf, 1.25], key: [0xffffff, 0.6] },
  evening: { sky: skyOf(["#3a2a78", "#e0607a", "#ffb35c"]), fog: 0x8a4a78, hemi: [0xffb0a0, 0x3a2a50, 1.35], amb: 0.5, moon: [0xffa060, 1.6], key: [0xffd0a0, 0.95] },
};
const hemi = new THREE.HemisphereLight(0x8fa2ff, 0x2a2140, 1.6); scene.add(hemi);
const amb = new THREE.AmbientLight(0xffffff, 0.55); scene.add(amb);
const moon = new THREE.DirectionalLight(0xc8d2ff, 1.7); moon.position.set(-20, 40, 30); scene.add(moon);
const key = new THREE.DirectionalLight(0xffe2c0, 1.1); key.position.set(10, 12, 25); scene.add(key);
const fill = new THREE.PointLight(0xffffff, 0, 22, 1.2); scene.add(fill); // the lamp of the indoor set in use
let lightNow = "night";
function applyLight(name) {
  if (name === lightNow) return;
  const L = LIGHT[name]; lightNow = name;
  scene.background = L.sky; scene.fog.color.setHex(L.fog);
  hemi.color.setHex(L.hemi[0]); hemi.groundColor.setHex(L.hemi[1]); hemi.intensity = L.hemi[2];
  amb.intensity = L.amb; moon.color.setHex(L.moon[0]); moon.intensity = L.moon[1]; key.color.setHex(L.key[0]); key.intensity = L.key[1];
}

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
    m.position.set(x, 1.5, z); m.rotation.y = ry; m.name = "fence"; scene.add(m);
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
      const p = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.92, h * 0.9), wm); p.userData.seeThrough = true;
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
  world.nightOnly = [];
  const stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.3, sizeAttenuation: true, fog: false })); scene.add(stars); world.nightOnly.push(stars);
  const moonM = new THREE.Mesh(new THREE.SphereGeometry(7, 24, 16), basic("#fff4cf", { fog: false })); moonM.position.set(-70, 80, -150); scene.add(moonM); world.nightOnly.push(moonM);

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

// ---------------------------------------------------------------- sets and props
let SETS = {};
const townObjs = [];
const setOrigin = new THREE.Vector3();
const makeProp = propFactory({ THREE, mat, basic, box, canvasTex });
const placed = new Map(); // "shot line:index" -> prop group
const setOf = (shot) => (shot.world || {}).set || "town";
const lightOf = (shot) => (shot.world || {}).light || (SETS[setOf(shot)] ? SETS[setOf(shot)].light : "night");
function applySet(shot) {
  const name = setOf(shot), S = SETS[name], w = shot.world || {}, light = lightOf(shot);
  applyLight(light);
  for (const o of townObjs) o.visible = !S;
  for (const k in SETS) SETS[k].group.visible = k === name;
  for (const o of world.nightOnly) o.visible = !S && light !== "day";
  for (const m of world.windows) m.visible = light !== "day";
  setOrigin.set(0, 0, 0); fill.intensity = 0;
  if (S) {
    setOrigin.copy(S.origin); const [c, i, x, y, z] = S.fill; fill.color.setHex(c); fill.intensity = i; fill.position.set(S.origin.x + x, y, z);
    if (S.hinge) S.hinge.rotation.y = w.door === "open" ? -1.9 : 0;
    if (S.sky) S.sky.color.set({ day: "#8fd6ff", evening: "#ff9a6a", night: "#1a1a4a" }[light]);
  }
}
function placeProps(shot) {
  for (const g of placed.values()) g.visible = false;
  (shot.props || []).forEach((p, i) => {
    const k = shot.line + ":" + i; let g = placed.get(k);
    if (!g) { g = makeProp(p.id); g.scale.setScalar(p.scale || 1); const r = p.rot || 0; if (Array.isArray(r)) g.rotation.set(...r.map((d) => (d * PI) / 180)); else g.rotation.y = (r * PI) / 180; g.userData.propId = p.id; scene.add(g); placed.set(k, g); }
    g.position.copy(v3(p.pos)).add(setOrigin); if (p.to) { const s = clamp((T_NOW - shot.start) / (shot.end - shot.start)); g.position.copy(v3(p.pos).lerp(v3(p.to), s)).add(setOrigin); }
    g.visible = true;
  });
}
let T_NOW = 0;
const propInShot = (shot, id) => { const i = (shot.props || []).findIndex((p) => p.id === id); return i < 0 ? null : placed.get(shot.line + ":" + i); };

// ---------------------------------------------------------------- avatars
const FACE = 256;
const faceCache = new Map();
function faceTexture(spec, mood, mouthOpen, blink) {
  const k = `${spec.skin}|${mood}|${mouthOpen}|${blink}|${spec.mustache || 0}|${spec.freckles ? 1 : 0}`;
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
    if (spec.mustache === "curly") { // the crook's tell: he keeps it in every disguise
      g.strokeStyle = "#15151a"; g.lineWidth = 15; g.lineCap = "round";
      for (const d of [-1, 1]) { g.beginPath(); g.moveTo(w / 2, my - 32); g.quadraticCurveTo(w / 2 + d * 34, my - 14, w / 2 + d * 62, my - 30); g.stroke(); g.lineWidth = 9; g.beginPath(); g.arc(w / 2 + d * 62, my - 42, 12, d > 0 ? PI * 0.5 : PI * 0.5, d > 0 ? -PI * 0.6 : PI * 1.6, d > 0); g.stroke(); g.lineWidth = 15; }
    } else if (spec.mustache) { g.fillStyle = "#f4f4f4"; g.strokeStyle = "#222"; g.lineWidth = 4; g.beginPath(); g.ellipse(w / 2 - 34, my - 26, 40, 16, 0.2, 0, PI * 2); g.ellipse(w / 2 + 34, my - 26, 40, 16, -0.2, 0, PI * 2); g.fill(); g.stroke(); }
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
  if (spec.tie) { const k = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.7, 0.03), mat(spec.tie)); k.position.set(0, 0.6, 0.285); torso.add(k); const c = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.14, 0.03), mat("#ffffff")); c.position.set(0, 0.97, 0.28); torso.add(c); }
  if (spec.stripe) { const k = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.2, 0.56), mat(spec.stripe)); k.position.y = 0.5; torso.add(k); }
  if (spec.badge) { const k = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.2, 0.03), basic(spec.badge)); k.position.set(0.28, 0.74, 0.285); torso.add(k); }
  if (spec.backpack) { const k = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.86, 0.36), mat(spec.backpack)); k.position.set(0, 0.55, -0.44); torso.add(k); }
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
  const addBox = (w, h, d, m, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); head.add(o); return o; };
  const addCyl = (r1, r2, h, m, y, z = 0) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, 22), m); o.position.set(0, y, z); head.add(o); return o; };
  if (spec.hair) {
    const hm = mat(spec.hair_color || "#2a1c14");
    addBox(0.96, 0.2, 0.96, hm, 0, 0.95, 0); addBox(0.96, 0.62, 0.16, hm, 0, 0.72, -0.42);
    for (const d of [-1, 1]) addBox(0.08, spec.hair === "bob" ? 0.72 : 0.34, spec.hair === "bob" ? 0.86 : 0.6, hm, d * 0.47, spec.hair === "bob" ? 0.62 : 0.8, -0.12);
    if (spec.hair === "short") { addBox(0.56, 0.14, 0.12, hm, -0.16, 0.87, 0.47); addBox(0.3, 0.16, 0.3, hm, 0.12, 1.1, 0.1); }
    if (spec.hair === "bob") addBox(0.94, 0.16, 0.08, hm, 0, 0.86, 0.47);
    if (spec.hair === "bun") { addBox(0.94, 0.1, 0.08, hm, 0, 0.88, 0.47); addBox(0.42, 0.36, 0.42, hm, 0, 1.2, -0.12); }
  }
  if (spec.hat === "fedora") { addCyl(0.84, 0.88, 0.07, hc, 0.92); addCyl(0.42, 0.5, 0.5, hc, 1.2); addCyl(0.505, 0.51, 0.14, mat("#e3262f"), 1.02); }
  if (spec.hat === "police") { addCyl(0.64, 0.5, 0.26, hc, 1.1); addCyl(0.52, 0.52, 0.14, mat("#111111"), 0.93); addBox(0.7, 0.05, 0.3, mat("#111111"), 0, 0.88, 0.58); addBox(0.18, 0.2, 0.05, basic("#ffd23f"), 0, 1.08, 0.56); }
  if (spec.headset) { const b = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.05, 8, 24, PI), mat("#23242c")); b.position.y = 0.5; head.add(b); for (const d of [-1, 1]) addBox(0.12, 0.3, 0.3, mat("#23242c"), d * 0.52, 0.48, 0); addBox(0.05, 0.05, 0.5, mat("#23242c"), -0.5, 0.3, 0.26); addBox(0.12, 0.09, 0.09, mat("#e3262f"), -0.44, 0.28, 0.52); }
  if (spec.glasses) for (const d of [-1, 1]) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.025, 6, 20), mat("#111111")); r.position.set(d * 0.22, 0.54, 0.48); head.add(r); if (d > 0) addBox(0.1, 0.03, 0.03, mat("#111111"), 0, 0.55, 0.49); }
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
  const a = { id, spec, root, body, hips, torso, legL, legR, armL, armR, head, faceMat, ball, phone, screen, phase: 0, lastFace: "", held: {} };
  root.traverse((o) => { o.userData.avatar = id; });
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
  a.root.rotation.set(0, 0, 0); a.torso.scale.set(1, 1, 1); a.armR.scale.set(1, 1, 1); if (a.ball) a.ball.rotation.set(0, 0, 0); // nothing may leak from the frame drawn before
  a.hips.position.set(0, 1.0, 0); a.body.position.set(0, 0, 0); a.torso.position.set(0, 0, 0);
}

function headWorld(a) { const v = new THREE.Vector3(0, 0.55, 0.1); a.head.localToWorld(v); return v; }

// pose one avatar for act at local time tau (global t)
function pose(a, c, t, tau, shotDur, beatPhase) {
  resetPose(a);
  const act = c.act || "idle";
  let p = v3(c.pos);
  if (c.to) p = p.lerp(v3(c.to), ease(tau / shotDur) * 0.15 + clamp(tau / shotDur) * 0.85);
  p.add(setOrigin); a.root.position.copy(p);
  a.root.rotation.y = ((c.face || 0) * PI) / 180;
  const sw = Math.sin(t * 9 + a.phase);
  const breathe = Math.sin(t * 2.2 + a.phase) * 0.02;
  a.torso.scale.set(1, 1 + breathe, 1);
  if (act === "sneak") {
    const ws = Math.sin(t * 6 + a.phase);
    a.legL.rotation.x = ws * 0.5; a.legR.rotation.x = -ws * 0.5; a.torso.rotation.x = 0.32; a.head.rotation.x = -0.2; a.head.rotation.y = Math.sin(t * 1.9) * 0.5;
    a.armL.rotation.x = -1.35 + ws * 0.15; a.armR.rotation.x = -1.35 - ws * 0.15; a.armL.rotation.z = 0.15; a.armR.rotation.z = -0.15;
    a.hips.position.y = 0.92 + Math.abs(Math.cos(t * 6 + a.phase)) * 0.1;
    if (c.to) { const d = v3(c.to).sub(v3(c.pos)); a.root.rotation.y = Math.atan2(d.x, d.z); }
  } else if (act.startsWith("walk") || act === "run") {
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
  } else if (act === "sit" || act === "sit_scroll" || act === "type") {
    a.legL.rotation.x = -1.5; a.legR.rotation.x = -1.5; a.hips.position.y = 0.5;
    if (act === "type") { a.armL.rotation.x = -1.2 + Math.sin(t * 17) * 0.09; a.armR.rotation.x = -1.2 - Math.sin(t * 17 + 1) * 0.09; a.armL.rotation.z = 0.12; a.armR.rotation.z = -0.12; a.head.rotation.x = 0.1; a.head.rotation.y = Math.sin(t * 1.1 + a.phase) * 0.12; }
  }
  else if (act === "cry") { a.head.rotation.x = 0.4; a.armL.rotation.x = -2.3; a.armR.rotation.x = -2.3; a.armL.rotation.z = 0.3; a.armR.rotation.z = -0.3; }
  else { a.armL.rotation.z = -0.08; a.armR.rotation.z = 0.08; a.head.rotation.y = Math.sin(t * 0.7 + a.phase) * 0.15; }
  if (act === "scroll" || act === "sit_scroll") { a.armR.rotation.x = -1.3; a.armR.rotation.z = -0.42; a.armL.rotation.x = -1.15 + Math.max(0, Math.sin(t * 5)) * 0.12; a.armL.rotation.z = 0.5; a.head.rotation.x = 0.24; a.head.rotation.y = 0; }
  else if (act === "call") { a.armR.scale.y = 0.62; a.armR.rotation.x = -2.75; a.armR.rotation.z = 0.02; a.armL.rotation.x = -1.1 + Math.sin(t * 6) * 0.35; a.armL.rotation.z = -0.25 + Math.sin(t * 4.1) * 0.2; a.head.rotation.x = Math.sin(t * 6) * 0.05; }
  else if (act === "handover") { const r = clamp(tau / 0.4); a.armL.rotation.x = -1.3 * ease(r); a.armR.rotation.x = -1.3 * ease(r); a.armL.rotation.z = 0.14; a.armR.rotation.z = -0.14; a.torso.rotation.x = 0.1 + Math.sin(t * 3) * 0.02; }
  else if (act === "think") { a.armR.rotation.x = -2.05; a.armR.rotation.z = -0.5; a.armL.rotation.x = -0.75; a.armL.rotation.z = 0.55; a.head.rotation.z = 0.1 + Math.sin(t * 1.6) * 0.05; a.head.rotation.x = -0.08; }
  else if (act === "facepalm") { a.armR.rotation.x = -2.35; a.armR.rotation.z = -0.55; a.head.rotation.x = 0.28; a.torso.rotation.x = 0.1; a.head.rotation.y = Math.sin(t * 5) * 0.12; }
  else if (act === "cheer") { const j = Math.abs(Math.sin(t * 6)); a.hips.position.y = 1.0 + j * 0.3; a.armL.rotation.z = -2.7 + j * 0.3; a.armR.rotation.z = 2.7 - j * 0.3; a.head.rotation.x = -0.2; }
  else if (act === "panic") { const ws = Math.sin(t * 15); a.legL.rotation.x = ws * 0.8; a.legR.rotation.x = -ws * 0.8; a.armL.rotation.z = -2.5 + Math.sin(t * 13) * 0.4; a.armR.rotation.z = 2.5 + Math.sin(t * 13) * 0.4; a.hips.position.y = 1.0 + Math.abs(ws) * 0.1; a.root.rotation.y += Math.sin(t * 7) * 0.4; }
  else if (act === "caught") { a.armL.rotation.x = -0.75; a.armR.rotation.x = -0.75; a.armL.rotation.z = 0.42; a.armR.rotation.z = -0.42; a.head.rotation.x = 0.3 + Math.sin(t * 1.4) * 0.05; }
  if (a.phone) a.phone.visible = !c.hold && !["think", "facepalm", "caught", "type"].includes(act);
  for (const k in a.held) a.held[k].visible = false;
  if (c.hold) {
    const h = (a.held[c.hold] ||= (() => { const g = makeProp(c.hold); g.traverse((o) => { o.userData.avatar = a.id; }); scene.add(g); return g; })());
    h.visible = true; a.root.updateMatrixWorld(true);
    const R = new THREE.Vector3(0, -0.98, 0.1), Lh = new THREE.Vector3(0, -0.98, 0.1); a.armR.localToWorld(R); a.armL.localToWorld(Lh);
    const both = ["hold", "handover"].includes(act) || c.hold === "parcel";
    h.position.copy(both ? R.add(Lh).multiplyScalar(0.5) : R); h.position.y -= c.hold === "parcel" ? 0.12 : 0.02;
    h.rotation.y = a.root.rotation.y; if (both) h.position.addScaledVector(new THREE.Vector3(Math.sin(h.rotation.y), 0, Math.cos(h.rotation.y)), c.hold === "parcel" ? 0.2 : 0.06);
  }
  if (a.ball && !["dribble", "dribble_tired", "hold", "look_up", "gasp", "exhausted"].includes(act)) {
    a.ball.position.set(a.root.position.x + 0.6, 0.27, a.root.position.z + 0.5);
  }
}

// ---------------------------------------------------------------- timeline helpers
let TL = null, CH = null, EP = "";
let bounceTimes = [];
let SIG = { word: "ฮึส!", sound: "huss" };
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
const bills = [];
for (let i = 0; i < 16; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.02, 0.2), ["#2f9a50", "#2f9a50", "#4fc470", "#4fc470", "#2f9a50", "#2f9a50"].map((c) => basic(c))); m.visible = false; scene.add(m); bills.push(m); }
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
  const party = setOf(shot) === "town" && lightOf(shot) === "night";
  let plaza = w.plaza || (party ? "on" : "off");
  let flick = 0;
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
  const crowd = w.crowd || (party ? "party" : "none");
  world.crowd.forEach((a, i) => {
    a.root.visible = crowd !== "none" && setOf(shot) === "town";
    if (!a.root.visible) return;
    const freeze = crowd === "frozen" || (crowd === "freeze_then_dance" && tau < speechDur * 0.4);
    const c = { pos: [a.root.position.x, 0, a.root.position.z], face: (a.root.rotation.y * 180) / PI, act: freeze ? "idle" : "dance" };
    const yaw = a.root.rotation.y;
    let ph = crowd === "party" ? (t / 0.6 + a.phase * 0.1) : bp;
    setOrigin.set(0, 0, 0); pose(a, c, t, tau, 1, ph);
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
  const hat = propInShot(shot, "blackhat");
  if (fx.includes("hat_glint") && hat) {
    const g = clamp((tau - 0.35) / 0.8);
    if (g > 0 && g < 1) { const s = Math.sin(g * PI); glint.visible = true; glint.position.copy(hat.position).add(new THREE.Vector3(0.2, 0.3, 0.2)); glint.scale.set(1.0 * s, 1.0 * s, 1); glint.material.rotation = g * 2; }
  }
  bills.forEach((m, i) => {
    m.visible = false; if (!fx.includes("money_fly")) return;
    const a = avatars.get("ch1"); if (!a || !a.root.visible) return;
    const r = rng(i * 77 + 3), k = ((tau - 0.15 - i * 0.09) / 1.5); if (k <= 0) return; const kk = k % 1;
    const ang = r() * PI * 2; m.visible = true;
    m.position.copy(a.root.position).add(new THREE.Vector3(Math.cos(ang) * (0.35 + kk * 1.3), 1.15 + kk * 2.6, 0.55 + Math.sin(ang) * kk * 0.8));
    m.rotation.set(t * 5 + i, t * 3 + i * 2, t * 2); m.scale.setScalar(kk > 0.85 ? (1 - kk) / 0.15 : 1);
  });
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
  if (subsLine !== line.id) { el.innerHTML = line.words.map((w, i) => `<span data-i="${i}">${w.w.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</span>`).join(""); line.words.forEach((w, i) => { el.children[i].dataset.w = w.w; }); subsLine = line.id; el.className = line.voice ? "said" : ""; }
  el.style.opacity = 1;
  const k = back(clamp((t - line.start) / 0.18));
  el.style.transform = `translateY(${(1 - k) * 30}px) scale(${0.92 + 0.08 * k})`;
  const spans = el.children;
  line.words.forEach((w, i) => { const on = t >= w.s && t < w.e + 0.05; spans[i].className = on ? "on" : ""; });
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
  if (style === "flag") return `<span class="flagcard"><small>🚩 จำไว้ข้อเดียว</small>${esc(text)}<small class="call">โดนโกง โทร 1441</small></span>`;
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
    const npc = avatars.get(shot.text_at ? castKey(shot, shot.text_at) : "npc3") || avatars.get("npc1");
    if (npc) { const p = project(headWorld(npc)); x = clamp(p.x + 120, 330, 760); y = clamp(p.y - 240, 220, 900); }
  }
  if (style === "name") { const c = avatars.get(castKey(shot, shot.text_at || "ch2")); if (c) { const p = project(headWorld(c)); x = Math.max(clamp(p.x - 250, 260, 820), el.offsetWidth / 2 + 34); y = clamp(p.y - 80, 220, 1100); } }
  if (style === "alert") { rot = Math.sin(t * 30) * (tau < 0.5 ? 2 : 0); y = 300; }
  if (style === "cliff") { y = 420; rot = Math.sin(t * 14) * 1.5; sc *= 1 + Math.sin(t * 6) * 0.03; }
  if (style === "clock") { y = 360; }
  if (style === "flag") { y = 440; }
  if (shot.phone) { x = 540; y = 205; sc *= 0.82; } // the phone screen owns the middle
  if (style === "meter") { const f = el.querySelector(".fill"); if (f) { const pct = lerp(34, 3, clamp(tau / 2.4)); f.style.width = pct + "%"; f.style.opacity = pct < 8 ? (Math.floor(t * 6) % 2 ? 1 : 0.35) : 1; } }
  if (!["meter", "chart", "clock"].includes(style)) { const most = 1000, wide = el.offsetWidth * (shot.phone ? 0.82 : 1); if (wide > most) sc *= most / wide; if (style === "name") x = clamp(x, 0, 1046 - Math.min(wide, most) / 2); } // a long label shrinks to fit
  el.style.opacity = clamp(tau / 0.08);
  el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${rot}deg) scale(${sc})`;
}

const castKey = (shot, id) => { const c = (shot.cast || []).find((x) => x.id === id); return c && c.as ? `${id}:${c.as}` : id; };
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
  while (hussEls.length < active.length) { const d = document.createElement("div"); d.className = "huss" + (SIG.sound === "huss" ? "" : " ting"); d.textContent = SIG.word; layer.appendChild(d); hussEls.push(d); }
  hussEls.forEach((d, i) => {
    const h = active[i];
    if (!h) { d.style.display = "none"; return; }
    let src = null;
    if (h.kind === "main" && shot.phone) src = { x: PHONE.x, y: PHONE.y - 250 };
    else if (h.kind === "main" && ch1) src = project(headWorld(ch1));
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
  if (ch1 && SIG.sound === "huss") {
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
  const fx = shot.fx || [], speech = Math.max(0.6, shot.speech_end - shot.start);
  if (fx.includes("siren")) { const k = Math.floor(t * 3.2) % 2, gr = fx2d.createLinearGradient(k ? W : 0, 0, k ? 0 : W, 0); gr.addColorStop(0, k ? "rgba(40,90,255,.42)" : "rgba(255,40,50,.42)"); gr.addColorStop(0.6, "rgba(0,0,0,0)"); fx2d.fillStyle = gr; fx2d.fillRect(0, 0, W, H); }
  if (fx.includes("hat_circle")) {
    const hat = propInShot(shot, "blackhat");
    if (hat) { const p = project(hat.position.clone().add(new THREE.Vector3(0, 0.12, 0))), k = ease((tau - 0.25) / 0.45); if (k > 0) { fx2d.save(); fx2d.strokeStyle = "#ff2d3a"; fx2d.lineWidth = 16; fx2d.lineCap = "round"; fx2d.beginPath(); for (let i = 0; i <= 60 * k; i++) { const a = -2.2 + (i / 60) * PI * 2.12, r = 118 + i * 0.35; fx2d[i ? "lineTo" : "moveTo"](p.x + Math.cos(a) * r * 1.15, p.y + Math.sin(a) * r * 0.9); } fx2d.stroke(); fx2d.restore(); } }
  }
  if (fx.includes("confetti")) { const r = rng(4242); for (let i = 0; i < 90; i++) { const x0 = r() * W, sp = 380 + r() * 420, y0 = -r() * 1500, col = ["#ff3d7f", "#3dd6ff", "#ffd23f", "#7ddf7a"][i % 4], y = y0 + tau * sp, a = tau * (3 + r() * 6) + i; if (y < -40 || y > 1280) continue; fx2d.save(); fx2d.translate(x0 + Math.sin(tau * 3 + i) * 40, y); fx2d.rotate(a); fx2d.fillStyle = col; fx2d.fillRect(-13, -8 * Math.abs(Math.cos(a)) - 2, 26, 16 * Math.abs(Math.cos(a)) + 4); fx2d.restore(); } }
  if (shot.phone) { fx2d.save(); fx2d.fillStyle = `rgba(10,10,30,${0.42 * clamp(tau / 0.25)})`; fx2d.fillRect(0, 0, W, H); fx2d.restore(); drawPhone(fx2d, shot.phone, tau, speech, fx.includes("ring")); }
  if (fx.includes("ring") && !shot.phone) { const a = avatars.get("ch1"); if (a && a.phone && a.root.visible) { const v = new THREE.Vector3(); a.phone.getWorldPosition(v); const p = project(v); fx2d.save(); fx2d.strokeStyle = "#ffd23f"; fx2d.lineWidth = 12; fx2d.lineCap = "round"; for (let i = 0; i < 3; i++) { const k = (tau * 2 + i / 3) % 1; fx2d.globalAlpha = 1 - k; for (const d of [0, PI]) { fx2d.beginPath(); fx2d.arc(p.x, p.y, 60 + k * 90, d - 0.6, d + 0.6); fx2d.stroke(); } } fx2d.restore(); } }
  if (fx.includes("no_voice")) {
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
  const from = v3(c.from).lerp(v3(c.from2 || c.from), k).add(setOrigin);
  const look = v3(c.look).lerp(v3(c.look2 || c.look), k).add(setOrigin);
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
  T_NOW = t;
  const inCast = new Set((shot.cast || []).map((c) => (c.as ? `${c.id}:${c.as}` : c.id)));
  applySet(shot); placeProps(shot);
  for (const [id, a] of avatars) {
    if (id.startsWith("npc1") && id.length === 6) continue; // crowd handled in updateWorld
    if (world.crowd.includes(a)) continue;
    a.root.visible = inCast.has(id); if (a.ball) a.ball.visible = inCast.has(id);
    for (const k in a.held) a.held[k].visible = false;
  }
  const said = line.voice && CH.voices && CH.voices[line.voice] ? CH.voices[line.voice].speaker : null;
  for (const c of shot.cast || []) {
    const id = c.as ? `${c.id}:${c.as}` : c.id;
    let a = avatars.get(id);
    if (!a) a = makeAvatar(id, c.as ? { ...CH.cast[c.id], ...CH.disguises[c.as] } : CH.cast?.[c.id] || npcSpec(hash(c.id)));
    a.root.visible = true; if (a.ball) a.ball.visible = true;
    pose(a, c, t, tau, dur, beatPhaseAt(t));
    let mouth = false;
    if (c.id === said && t >= line.start && t < line.end) mouth = Math.sin(t * 24) + Math.sin(t * 15.3) > -0.3;
    if (c.id === "ch1" && SIG.sound === "huss") for (const h of TL.huss) if (h.kind === "main" && t >= h.t && t < h.t + 0.16) mouth = true;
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
  camera.updateMatrixWorld(true); scene.updateMatrixWorld(true);
  setHuss(t, shot); // before the render: it also places the breath puffs
  renderer.render(scene, camera);
  setTitle(t); setLabel(shot, line, t); setEnd(t); draw2d(t, shot);
  const cur = TL.lines.find((l) => t >= l.start - 0.05 && t <= l.end + 0.35) || null;
  setSubs(t < TL.end_card ? cur : null, t);
  const fl = $("flash");
  fl.style.opacity = shot.text_style === "alert" ? clamp(1 - tau / 0.12) * 0.7 : (tau < 0.05 && shot.line !== TL.shots[0].line && shot.cam.from[1] > 10 ? 0.25 : 0);
}

window.renderAt = (t) => { const shot = shotAt(t); frame(t, shot); return true; };
// opt: {text, sticker, side, tone, low, cam, cast: {"ch4": {"mood": "evil"}}}: one cover idea; the scene is a shot, re-framed for a still
window.coverAt = (t, opt) => {
  opt = opt || TL.cover || {};
  const base = shotAt(t), who = opt.cast || {};
  const shot = { ...base, shake: 0, phone: opt.keep_phone ? base.phone : null, cam: opt.cam ? { ...opt.cam } : base.cam, cast: (base.cast || []).map((c) => ({ ...c, ...(who[c.id] || {}) })) };
  frame(t, shot);
  if (opt.focus) { // frame this person's face: the free space is under the text
    const k = shot.cast.find((c) => c.id === opt.focus), a = avatars.get(k.as ? `${k.id}:${k.as}` : k.id), at = (y, z) => a.head.localToWorld(new THREE.Vector3(0, y, z));
    const face = at(0.42, 0.47), high = at(0.65, 0.47).distanceTo(at(0.2, 0.47)), n = face.clone().sub(at(0.42, -0.45)).setY(0).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), ((opt.angle || 0) * Math.PI) / 180);
    const unit = high / (opt.size || 420), d = (unit * H) / (2 * Math.tan((25 * Math.PI) / 180)), y = opt.low ? 560 : (opt.text || []).length === 1 ? 780 : 890;
    const from = face.clone().addScaledVector(n, d).add(new THREE.Vector3(0, opt.up || 0, 0)).sub(setOrigin), look = face.clone().add(new THREE.Vector3(0, (y - H / 2) * unit, 0)).sub(setOrigin);
    shot.cam = { from: from.toArray(), look: look.toArray(), fov: 50 };
    frame(t, shot);
  }
  for (const id of ["subs", "label", "end", "title", "badge", "flash"]) $(id).style.opacity = 0;
  const lines = opt.text || CH.cover_text || [TL.title], c = $("cover"), c1 = c.querySelector(".c1"), c3 = c.querySelector(".c3");
  c.style.display = "block"; c.className = `${opt.tone || "yellow"}${opt.low ? " low" : ""}`;
  c1.replaceChildren(...lines.map((s, i) => { const e = document.createElement("span"); e.textContent = s; if (i === lines.length - 1) e.className = "hot"; return e; }));
  let small = 999;
  for (const e of c1.children) { // as big as the frame allows
    e.style.fontSize = "100px"; e.style.width = "max-content";
    const px = Math.min(210, Math.floor((100 * (e.className ? 940 : 1000)) / (e.offsetWidth + (e.className ? 0 : 16))));
    e.style.fontSize = px + "px"; small = Math.min(small, px);
  }
  c3.style.display = opt.sticker ? "block" : "none"; c3.textContent = opt.sticker || ""; c3.className = "c3 " + (opt.side === "left" ? "left" : "right");
  c.querySelector(".namechip").textContent = CH.standalone ? "คดีจริง" : TL.title.split(":")[0].trim();
  // what would spoil it, measured
  const faults = [], texts = [...c1.children].map(rectOf), boxes = [...texts, ...(opt.sticker ? [rectOf(c3)] : [])];
  if (small < 130) faults.push(`text is only ${small}px: use fewer letters per line (at most about 10)`);
  if (boxes.some((r) => r.x < 0 || r.x + r.w > W)) faults.push("text or sticker leaves the frame");
  let best = 0;
  for (const k of shot.cast) {
    const id = k.as ? `${k.id}:${k.as}` : k.id, a = avatars.get(id); if (!a) continue;
    const pts = [[0, 0.47], [-0.3, 0.65], [0.3, 0.65], [-0.3, 0.2], [0.3, 0.2]].map(([x, y]) => a.head.localToWorld(new THREE.Vector3(x, y, 0.47))), pr = pts.map(project);
    const xs = pr.map((p) => p.x), ys = pr.map((p) => p.y), r = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    const back = a.head.localToWorld(new THREE.Vector3(0, 0.47, -0.45)), facing = pts[0].clone().sub(back).normalize().dot(camera.position.clone().sub(pts[0]).normalize());
    if (facing < 0.3 || !pr.every((p) => p.vis)) continue;
    // brows, both edges of both eyes, both ends of the mouth: a cover needs every one of them
    const marks = [[-0.2, 0.67], [0.2, 0.67], [-0.26, 0.54], [-0.17, 0.54], [0.17, 0.54], [0.26, 0.54], [-0.1, 0.27], [0, 0.27], [0.1, 0.27]].map(([x, y]) => a.head.localToWorld(new THREE.Vector3(x, y, 0.47)));
    const seen = marks.map(project).filter((p, i) => p.x > 0 && p.x < W && p.y > 0 && p.y < H && !boxes.some((b) => p.x > b.x - 10 && p.x < b.x + b.w + 10 && p.y > b.y - 10 && p.y < b.y + b.h + 10) && !blockedBy(marks[i], (o) => o.userData.avatar === id)).length;
    if (seen === marks.length) best = Math.max(best, r.h);
    else if (r.h > 150) faults.push(`the face of ${k.id} is covered or cut (face x ${Math.round(r.x)}..${Math.round(r.x + r.w)}, y ${Math.round(r.y)}..${Math.round(r.y + r.h)}; the text ends at y ${Math.round(Math.max(...texts.map((b) => b.y + b.h)))})`);
  }
  if (best < 170) faults.push(`no clear face at least 170px high (biggest: ${Math.round(best)}px): frame a face with focus and size`);
  return faults;
};

// ---------------------------------------------------------------- layout audit: faults found by geometry, no LLM, no cost
const ray = new THREE.Raycaster();
const rectOf = (el) => { const s = $("stage").getBoundingClientRect(), r = el.getBoundingClientRect(); return { x: r.left - s.left, y: r.top - s.top, w: r.width, h: r.height }; };
const overlap = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? (w * h) / (a.w * a.h) : 0; };
function blockedBy(point, own) {
  const dir = point.clone().sub(camera.position), dist = dir.length(); ray.set(camera.position, dir.normalize()); ray.far = dist - 0.06; ray.near = 0.05; ray.camera = camera;
  for (const h of ray.intersectObjects(scene.children, true)) {
    let o = h.object, vis = true; for (let q = o; q; q = q.parent) if (!q.visible) vis = false;
    if (!vis || o.isSprite || o.isPoints || o.userData.seeThrough || own(o)) continue;
    if (o.material && !Array.isArray(o.material) && o.material.blending === THREE.AdditiveBlending) continue;
    let n = o; while (n && !n.name && n.parent) n = n.parent;
    return o.userData.avatar ? "avatar " + o.userData.avatar : (n && n.name) || "scenery";
  }
  return null;
}
window.auditAt = (t) => {
  window.renderAt(t);
  const shot = shotAt(t), faults = [], faces = [];
  const label = $("label"), subs = $("subs"), labelR = +label.style.opacity > 0.5 && label.firstChild ? rectOf(label.firstChild) : null;
  const titleOn = +$("title").style.opacity > 0.5, subsOn = +subs.style.opacity > 0.5;
  const phoneR = shot.phone ? { x: PHONE.x - PHONE.w / 2, y: PHONE.y - PHONE.h / 2, w: PHONE.w, h: PHONE.h } : null;
  for (const c of shot.cast || []) {
    const id = c.as ? `${c.id}:${c.as}` : c.id, a = avatars.get(id); if (!a) continue;
    const pts = [[0, 0.47], [-0.3, 0.65], [0.3, 0.65], [-0.3, 0.2], [0.3, 0.2]].map(([x, y]) => a.head.localToWorld(new THREE.Vector3(x, y, 0.47)));
    const back = a.head.localToWorld(new THREE.Vector3(0, 0.47, -0.45)), nrm = pts[0].clone().sub(back).normalize();
    const facing = nrm.dot(camera.position.clone().sub(pts[0]).normalize());
    const pr = pts.map(project), xs = pr.map((p) => p.x), ys = pr.map((p) => p.y);
    const r = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    const inside = pr.filter((p) => p.vis && p.x > 0 && p.x < W && p.y > 0 && p.y < H).length;
    const f = { id: c.id, facing: +facing.toFixed(2), size: Math.round(r.h), rect: [r.x, r.y, r.w, r.h].map(Math.round), inside };
    faces.push(f);
    if (facing < 0.15 || r.h < 40 || inside === 0) continue;
    const hits = pts.map((p) => blockedBy(p, (o) => o.userData.avatar === id)).filter(Boolean);
    if (hits.length >= 2) { f.blocked = hits.length; faults.push({ kind: "face_covered", who: c.id, by: hits[0], detail: `${hits.length}/5 face points of ${c.id} are behind ${hits[0]}` }); }
    if (inside < 5 && r.h > 150) faults.push({ kind: "face_cropped", who: c.id, detail: `face of ${c.id} is cut by the frame edge` });
    if (!phoneR && labelR && r.h > 60 && overlap(r, labelR) > 0.25) faults.push({ kind: "label_on_face", who: c.id, detail: `on-screen label covers ${Math.round(overlap(r, labelR) * 100)}% of ${c.id}'s face` });
    if (!phoneR && subsOn && r.h > 60 && overlap(r, rectOf(subs)) > 0.25) faults.push({ kind: "subtitle_on_face", who: c.id, detail: `subtitle covers ${c.id}'s face` });
  }
  const main = faces.filter((f) => /^ch/.test(f.id));
  if (main.length && !main.some((f) => f.inside >= 3) && !shot.phone) faults.push({ kind: "nobody_visible", detail: "cast is listed but no face is in the frame" });
  if (labelR && (labelR.x < 24 || labelR.x + labelR.w > W - 24)) faults.push({ kind: "label_cut", detail: `label runs out of the frame (x ${Math.round(labelR.x)}..${Math.round(labelR.x + labelR.w)})` });
  if (labelR && phoneR && labelR.y + labelR.h > phoneR.y + 40) faults.push({ kind: "label_on_phone", detail: "label covers the phone screen" });
  if (subsOn && subs.getBoundingClientRect().height > 64 * 1.32 * 2.4) faults.push({ kind: "subtitle_3_lines", detail: "subtitle needs more than two lines" });
  if (titleOn && rectOf(document.querySelector("#title .t1")).h > 200 * 1.9) faults.push({ kind: "title_wraps", detail: "series name wraps to more than two lines" });
  let hat = null; const hg = propInShot(shot, "blackhat");
  if (hg) {
    const c = hg.position.clone().add(new THREE.Vector3(0, 0.16, 0)), p = project(c), e = project(c.clone().add(new THREE.Vector3(0.42, 0, 0)));
    let own = (o) => { for (let q = o; q; q = q.parent) if (q === hg) return true; return false; };
    hat = { x: Math.round(p.x), y: Math.round(p.y), width: Math.round(Math.abs(e.x - p.x) * 2), inside: p.vis && p.x > 40 && p.x < W - 40 && p.y > 130 && p.y < H - 100, covered_by: blockedBy(c, own) };
    if (!hat.inside) faults.push({ kind: "hat_outside", detail: "the black hat is outside the frame" });
    else if (hat.covered_by) faults.push({ kind: "hat_covered", detail: `the black hat is behind ${hat.covered_by}` });
    else if (hat.width < 34) faults.push({ kind: "hat_too_small", detail: `the black hat is only ${hat.width}px wide` });
    else if (subsOn && p.y > rectOf(subs).y - 10 && p.y < rectOf(subs).y + rectOf(subs).h) faults.push({ kind: "hat_under_subtitle", detail: "the black hat is behind the subtitle" });
    else if (phoneR && overlap({ x: p.x - 20, y: p.y - 20, w: 40, h: 40 }, phoneR) > 0) faults.push({ kind: "hat_covered", detail: "the black hat is behind the phone screen" });
  }
  return { line: shot.line, t, faults, faces, hat };
};

window.loadEpisode = async (ep) => {
  EP = ep.replace(/\/$/, "");
  TL = await (await fetch(`../${EP}/out/timeline.json`)).json();
  CH = await (await fetch(`../${EP}/../channel.json`)).json().catch(() => ({}));
  await document.fonts.load('700 60px "Kanit"'); await document.fonts.load('600 60px "Kanit"');
  bounceTimes = TL.bounces.map((b) => b.t);
  if (TL.signature) SIG = TL.signature;
  const before = new Set(scene.children);
  buildWorld();
  for (const o of scene.children) if (!before.has(o) && !o.isLight) townObjs.push(o);
  SETS = buildSets({ THREE, scene, mat, basic, box, canvasTex });
  const end = $("end"); if (TL.end) { end.querySelector(".e1").textContent = TL.end.next; end.querySelector(".e2").textContent = TL.end.tease; }
  for (const [id, spec] of Object.entries(CH.cast || {})) makeAvatar(id, spec);
  $("badge").textContent = CH.channel || "";
  const [t1, ...t2] = TL.title.split(CH.standalone ? /\s+:\s+/ : /\s+(?=EP\.)/);
  $("title").querySelector(".t1").textContent = t1.trim();
  $("title").querySelector(".t2").textContent = t2.join(" ").trim();
  const t1el = $("title").querySelector(".t1"); t1el.style.whiteSpace = "nowrap"; // long show names shrink to fit
  const probe = document.createElement("canvas").getContext("2d"); probe.font = "700 168px Kanit";
  t1el.style.fontSize = Math.min(168, Math.floor((168 * 940) / probe.measureText(t1el.textContent).width)) + "px";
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
