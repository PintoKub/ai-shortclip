// Indoor sets. Each one is a group far from the town, built once, shown only when a shot asks for it.
// Coordinates inside a set are local: the engine adds `origin` to cast, props and camera.
// Adding a set = one entry here + one entry in blocky/vocab.json (map, cams), nothing else.
export function buildSets({ THREE, scene, mat, basic, box, canvasTex }) {
  const PI = Math.PI;
  const sets = {};
  const add = (name, x, spec, build) => {
    const g = new THREE.Group(); g.position.set(x, 0, 0); g.visible = false; scene.add(g);
    sets[name] = { group: g, origin: new THREE.Vector3(x, 0, 0), ...spec, ...(build(g) || {}) };
  };
  const cyl = (r1, r2, h, m, x, y, z, g, seg = 16) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg), m); o.position.set(x, y, z); g.add(o); return o; };
  const panel = (w, h, tex, x, y, z, g, ry = 0) => { const o = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex })); o.position.set(x, y, z); o.rotation.y = ry; g.add(o); return o; };
  const sign = (text, bg, fg, w, h, size) => canvasTex(w, h, (c) => {
    c.fillStyle = bg; c.fillRect(0, 0, w, h); c.strokeStyle = "#111"; c.lineWidth = 14; c.strokeRect(7, 7, w - 14, h - 14);
    c.fillStyle = fg; c.font = `700 ${size}px Kanit`; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(text, w / 2, h / 2 + 6);
  });
  const room = (g, w, wallColor, floorColor, bandColor, zBack) => {
    const depth = 9 - zBack;
    box(w + 0.4, 0.1, depth, mat(floorColor), 0, 0, zBack + depth / 2, g);
    for (let x = -w / 2 + 1; x < w / 2; x += 1) box(0.03, 0.012, depth, mat(bandColor), x, 0.052, zBack + depth / 2, g);
    box(w + 0.4, 9, 0.2, mat(wallColor), 0, 4.5, zBack - 0.1, g);
    for (const s of [-1, 1]) box(0.2, 9, depth, mat(wallColor), s * (w / 2 + 0.1), 4.5, zBack + depth / 2, g);
    box(w, 0.28, 0.05, mat(bandColor), 0, 0.19, zBack + 0.03, g);
  };

  // ------------------------------------------------------------ home: you just moved in
  add("home", 300, { light: "day", fill: [0xffe0b0, 13, 0.5, 3.9, 1.5] }, (g) => {
    room(g, 10, "#f0cf95", "#a8683c", "#8a5230", -4);
    // rug, sofa, low table
    box(4.4, 0.03, 2.8, mat("#d8556b"), -1.5, 0.07, -1.2, g); box(3.9, 0.034, 2.3, mat("#f2a0a0"), -1.5, 0.07, -1.2, g);
    const sofa = mat("#2f8f9d"), sofaD = mat("#25737e");
    box(3.0, 0.36, 1.1, sofa, -1.6, 0.23, -2.7, g); box(3.0, 1.0, 0.32, sofaD, -1.6, 0.72, -3.3, g);
    for (const s of [-1, 1]) box(0.32, 0.72, 1.16, sofaD, -1.6 + s * 1.62, 0.41, -2.7, g);
    box(0.62, 0.55, 0.2, mat("#ffd23f"), -2.6, 0.7, -3.0, g).rotation.z = 0.15;
    box(1.6, 0.08, 0.8, mat("#c98b4e"), -1.5, 0.51, -1.0, g);
    for (const [x, z] of [[-2.2, -1.3], [-0.8, -1.3], [-2.2, -0.7], [-0.8, -0.7]]) box(0.09, 0.45, 0.09, mat("#8a5230"), x, 0.27, z, g);
    cyl(0.09, 0.08, 0.2, mat("#ffffff"), -1.05, 0.65, -1.0, g);
    // window with a sky that follows the time of day
    const sky = basic("#8fd6ff");
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 1.5), sky); pane.position.set(-2.7, 2.6, -3.97); g.add(pane);
    const cloud = basic("#ffffff"); box(0.6, 0.16, 0.01, cloud, -3.0, 2.85, -3.96, g); box(0.35, 0.14, 0.01, cloud, -2.8, 2.97, -3.96, g);
    const fr = mat("#ffffff"); box(2.2, 0.12, 0.1, fr, -2.7, 3.38, -3.94, g); box(2.2, 0.12, 0.1, fr, -2.7, 1.82, -3.94, g);
    for (const x of [-3.72, -2.7, -1.68]) box(0.1, 1.6, 0.1, fr, x, 2.6, -3.94, g);
    for (const x of [-4.0, -1.4]) box(0.5, 1.95, 0.12, mat("#ff8a5c"), x, 2.6, -3.88, g);
    // front door: hinged on its left edge, bright street behind it
    const out = canvasTex(256, 460, (c, w, h) => { c.fillStyle = "#a9e2ff"; c.fillRect(0, 0, w, h * 0.55); c.fillStyle = "#7cc46a"; c.fillRect(0, h * 0.55, w, h * 0.2); c.fillStyle = "#8b8b98"; c.fillRect(0, h * 0.75, w, h * 0.25); c.fillStyle = "#e2707a"; c.fillRect(30, h * 0.3, 110, h * 0.27); c.fillStyle = "#8a3f4a"; c.beginPath(); c.moveTo(18, h * 0.3); c.lineTo(85, h * 0.18); c.lineTo(152, h * 0.3); c.fill(); });
    panel(1.5, 2.8, out, 2.9, 1.45, -3.97, g);
    for (const [w, h, x, y] of [[0.14, 2.95, 2.09, 1.48], [0.14, 2.95, 3.71, 1.48], [1.76, 0.14, 2.9, 2.92]]) box(w, h, 0.14, mat("#ffffff"), x, y, -3.92, g);
    const hinge = new THREE.Group(); hinge.position.set(2.17, 1.43, -3.88); g.add(hinge);
    box(1.46, 2.76, 0.09, mat("#b8432f"), 0.73, 0, 0, hinge); box(1.0, 0.95, 0.03, mat("#9a3626"), 0.73, 0.65, 0.05, hinge); box(1.0, 0.95, 0.03, mat("#9a3626"), 0.73, -0.62, 0.05, hinge);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), mat("#ffd23f")); knob.position.set(1.28, -0.05, 0.1); hinge.add(knob);
    box(1.5, 0.03, 0.8, mat("#5b7f4a"), 2.9, 0.07, -3.2, g);
    // picture and clock
    panel(0.9, 0.9, canvasTex(128, 128, (c) => { c.fillStyle = "#fff"; c.fillRect(0, 0, 128, 128); c.fillStyle = "#3dd6ff"; c.fillRect(10, 10, 108, 60); c.fillStyle = "#2e7d46"; c.fillRect(10, 70, 108, 48); c.fillStyle = "#ffd23f"; c.fillRect(82, 20, 22, 22); }), 0.1, 2.5, -3.96, g);
    const cl = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.06, 24), mat("#ffffff")); cl.rotation.x = PI / 2; cl.position.set(1.3, 3.3, -3.94); g.add(cl);
    box(0.04, 0.22, 0.02, basic("#111"), 1.3, 3.4, -3.9, g); box(0.16, 0.04, 0.02, basic("#111"), 1.37, 3.3, -3.9, g);
    // moving boxes, plant, floor lamp, shelf
    const card = mat("#c9975b"), tape = mat("#e9d3a6");
    for (const [size, x, y, z, ry] of [[1.1, -4.3, 0.57, -3.1, 0.05], [0.6, -4.3, 1.36, -3.1, -0.1], [0.8, -4.45, 0.43, -1.9, 0.2]]) {
      const b = new THREE.Group(); b.position.set(x, y, z); b.rotation.y = ry; g.add(b);
      box(size, size * 0.95, size * 0.95, card, 0, 0, 0, b); box(0.14, size * 0.96, size * 0.97, tape, 0, 0, 0, b);
    }
    cyl(0.26, 0.2, 0.45, mat("#d8784a"), 1.25, 0.28, -3.5, g); for (const [x, y, s] of [[1.25, 0.85, 0.55], [1.05, 1.2, 0.4], [1.42, 1.3, 0.4]]) box(s, s, s, mat("#3c9a55"), x, y, -3.5, g);
    cyl(0.04, 0.04, 2.0, mat("#444"), 0.45, 1.05, -3.6, g); cyl(0.22, 0.36, 0.42, basic("#ffe6a8"), 0.45, 2.15, -3.6, g);
    box(0.5, 0.08, 2.4, mat("#8a5230"), 4.7, 1.45, -1.4, g); for (const [z, h, c] of [[-2.3, 0.5, "#ff3d7f"], [-2.12, 0.42, "#3dd6ff"], [-1.95, 0.55, "#ffd23f"], [-1.78, 0.46, "#2e7d46"]]) box(0.36, h, 0.14, mat(c), 4.7, 1.49 + h / 2, z, g);
    return { hinge, sky };
  });

  // ------------------------------------------------------------ hideout: the crook's call centre
  add("hideout", 360, { light: "night", fill: [0xb8ffe0, 15, 0, 3.8, 1.5] }, (g) => {
    room(g, 11, "#3a3160", "#4b4760", "#272042", -4.5);
    const board = canvasTex(1024, 480, (c, w, h) => {
      c.fillStyle = "#101820"; c.fillRect(0, 0, w, h); c.strokeStyle = "#39ff9c"; c.lineWidth = 12; c.strokeRect(8, 8, w - 16, h - 16);
      c.fillStyle = "#39ff9c"; c.font = "700 84px Kanit"; c.textAlign = "center"; c.fillText("ยอดคนหลงเชื่อวันนี้", w / 2, 105);
      c.textAlign = "left"; c.font = "700 54px Kanit";
      [["พัสดุ", 0.92, "#ffd23f"], ["งานสบาย", 0.6, "#ff3d7f"], ["ลงทุน", 0.42, "#3dd6ff"]].forEach(([n, v, col], i) => { const y = 205 + i * 92; c.fillStyle = "#fff"; c.fillText(n, 60, y); c.fillStyle = col; c.fillRect(330, y - 46, 600 * v, 56); });
    });
    box(5.9, 2.85, 0.1, mat("#0b0f14"), 0, 3.0, -4.42, g); panel(5.6, 2.6, board, 0, 3.0, -4.35, g);
    for (const s of [-1, 1]) box(0.08, 0.08, 12, basic("#39ff9c"), s * 5.4, 3.9, 1.4, g);
    const desk = mat("#6d5a48"), dark = mat("#15161c");
    for (const x of [-3, 0, 3]) {
      box(2.0, 0.08, 0.85, desk, x, 0.82, -1.75, g); box(1.9, 0.75, 0.05, mat("#544437"), x, 0.42, -1.36, g);
      box(0.8, 0.36, 0.7, mat("#23242c"), x, 0.23, -2.75, g); box(0.8, 0.9, 0.1, mat("#23242c"), x, 0.75, -3.15, g);
      const m = new THREE.Group(); m.position.set(x + 0.68, 1.16, -1.7); m.rotation.y = -0.45; g.add(m);
      box(0.72, 0.5, 0.06, dark, 0, 0, 0, m); box(0.62, 0.4, 0.01, basic("#39ff9c"), 0, 0, -0.036, m); box(0.12, 0.2, 0.1, dark, 0, -0.32, 0, m);
      box(0.2, 0.035, 0.36, dark, x - 0.62, 0.88, -1.72, g); box(0.17, 0.01, 0.3, basic("#8ff0ff"), x - 0.62, 0.9, -1.72, g);
      cyl(0.015, 0.015, 4.2, dark, x * 1.28, 6.9, -1.6, g); cyl(0.12, 0.42, 0.3, mat("#2f7f5c"), x * 1.28, 4.75, -1.6, g); cyl(0.13, 0.13, 0.08, basic("#d6ffe6"), x * 1.28, 4.6, -1.6, g);
    }
    // rack with the disguises
    cyl(0.05, 0.05, 2.3, mat("#8d6a45"), 4.6, 1.2, -3.2, g); box(1.2, 0.06, 0.06, mat("#8d6a45"), 4.6, 2.2, -3.2, g); cyl(0.35, 0.4, 0.08, mat("#8d6a45"), 4.6, 0.1, -3.2, g);
    const cap = (x, y, c1, c2) => { box(0.5, 0.2, 0.5, mat(c1), x, y, -3.1, g); box(0.48, 0.05, 0.26, mat(c2), x, y - 0.08, -2.76, g); };
    cap(4.1, 2.02, "#ff7a1a", "#c4540a"); cap(5.05, 2.02, "#24356b", "#111111"); box(0.12, 0.12, 0.02, basic("#ffd23f"), 5.05, 2.05, -2.84, g);
    // scripts pinned to the left wall
    for (let i = 0; i < 5; i++) { const p = box(0.02, 0.62, 0.46, mat(i % 2 ? "#fff6d8" : "#ffffff"), -5.46, 1.7 + (i % 2) * 0.75, -3.6 + i * 0.62, g); for (let k = 0; k < 4; k++) box(0.025, 0.03, 0.32, basic("#777"), -5.45, 1.5 + (i % 2) * 0.75 + k * 0.12, p.position.z, g); }
  });

  // ------------------------------------------------------------ police station
  add("station", 420, { light: "day", fill: [0xe8f2ff, 11, 0, 3.9, 1.0] }, (g) => {
    room(g, 10, "#bcd6ee", "#8f9aa8", "#3a5a8c", -4);
    box(10, 1.1, 0.04, mat("#5b86bd"), 0, 0.85, -3.98, g);
    box(5.4, 0.9, 0.1, mat("#24356b"), 0.4, 3.55, -3.94, g); panel(5.2, 0.76, sign("สถานีตำรวจบล็อกทาวน์", "#24356b", "#ffd23f", 1040, 152, 88), 0.4, 3.55, -3.88, g);
    box(3.6, 1.0, 0.8, mat("#7a5a3c"), 0.2, 0.55, -1.5, g); box(3.9, 0.09, 1.0, mat("#c9a06a"), 0.2, 1.08, -1.5, g);
    box(0.5, 0.36, 0.02, mat("#fff"), 1.4, 1.3, -1.3, g); box(0.34, 0.05, 0.03, basic("#d1232a"), 1.4, 1.34, -1.29, g);
    panel(1.5, 1.9, canvasTex(300, 380, (c, w, h) => {
      c.fillStyle = "#e3262f"; c.fillRect(0, 0, w, h); c.strokeStyle = "#fff"; c.lineWidth = 10; c.strokeRect(12, 12, w - 24, h - 24); c.textAlign = "center"; c.fillStyle = "#fff";
      c.font = "700 44px Kanit"; c.fillText("โดนโกง โทร", w / 2, 100); c.font = "700 128px Kanit"; c.fillText("1441", w / 2, 230); c.font = "600 36px Kanit"; c.fillText("ตลอด 24 ชั่วโมง", w / 2, 310);
    }), 3.6, 2.3, -3.93, g);
    box(2.0, 0.1, 0.6, mat("#7a5a3c"), 3.6, 0.4, -2.9, g); for (const x of [2.8, 4.4]) box(0.1, 0.36, 0.5, mat("#444"), x, 0.2, -2.9, g);
    // cell
    box(2.5, 3.1, 0.06, mat("#4a5160"), -3.65, 1.55, -3.95, g); const steel = mat("#6d7686");
    for (let x = -4.8; x <= -2.3; x += 0.42) cyl(0.045, 0.045, 3.1, steel, x, 1.6, -2.4, g, 8);
    box(2.7, 0.12, 0.12, steel, -3.6, 3.15, -2.4, g); box(2.7, 0.1, 0.12, steel, -3.6, 0.12, -2.4, g); box(0.1, 3.1, 1.6, steel, -2.25, 1.6, -3.2, g);
  });

  // ------------------------------------------------------------ stage: famous real cases, played again by the people of Block Town
  add("stage", 480, { light: "day", fill: [0xffe6c0, 14, 0, 3.9, 1.4] }, (g) => {
    room(g, 12, "#28406b", "#b97a45", "#8a5230", -4.5);
    box(14, 6, 0.2, mat("#28406b"), 0, 11.9, -4.6, g); // wide shots look above the wall
    const land = ["..........##......................####....", "..######.####.......#..#.##############...", ".########.##.......#############.######...", "..########........#################..#....",
      "...######.........#.###############.#.....", "....#####..........##.############.#......", "....###...........#######.########........", ".....##.#........########.####.###........", "......##.........##########.#...##........",
      ".......####.......########..#...#.#.......", ".......######.......#####........#.##.....", ".......######.......#####..........#.##...", "........####........####.#........####....", "........###.........###.#........######...", "........##...........#...........######...",
      "........##.....................##......#..", "........#............................#...."];
    const map = canvasTex(1260, 560, (c, w, h) => {
      c.fillStyle = "#8fd6ff"; c.fillRect(0, 0, w, h);
      land.forEach((row, y) => [...row].forEach((ch, x) => { if (ch === "#") { c.fillStyle = (x + y) % 2 ? "#6fcf7c" : "#62c270"; c.fillRect(x * 30, 20 + y * 31, 30, 31); } }));
    });
    box(8.2, 3.75, 0.1, mat("#7a4a2a"), 0, 3.0, -4.42, g); panel(7.9, 3.45, map, 0, 3.0, -4.35, g);
    box(4.4, 0.95, 0.12, mat("#ffd23f"), 0, 5.5, -4.2, g); panel(4.2, 0.78, sign("คดีจริงจากทั่วโลก", "#d1232a", "#ffffff", 840, 156, 92), 0, 5.5, -4.12, g);
    const red = mat("#c4202b"), dark = mat("#98141f"); // curtains
    for (const s of [-1, 1]) for (let i = 0; i < 5; i++) cyl(0.2, 0.24, 7, i % 2 ? dark : red, s * (4.45 + i * 0.36), 3.5, -4.0 + (i % 2) * 0.12, g);
    for (let i = 0; i < 9; i++) cyl(0.1, 0.12, 0.16, basic("#fff2b8"), -4.8 + i * 1.2, 0.14, 4.6, g); // footlights
  });
  return sets;
}
