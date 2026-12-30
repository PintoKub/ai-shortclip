// Small things a shot can place in the scene (shot.props) or a character can carry (cast[].hold).
export function propFactory({ THREE, mat, basic, box, canvasTex }) {
  const PI = Math.PI;
  const cyl = (r1, r2, h, m, y, g) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, 22), m); o.position.y = y; g.add(o); return o; };
  let parcelTex = null;
  const make = {
    // origin = centre of the brim, so it can sit on any surface
    blackhat(g) { const m = mat("#17171d"); cyl(0.42, 0.44, 0.045, m, 0.02, g); cyl(0.2, 0.25, 0.28, m, 0.18, g); cyl(0.254, 0.258, 0.075, mat("#e3262f"), 0.085, g); },
    parcel(g) {
      parcelTex ||= canvasTex(256, 200, (c, w, h) => { c.fillStyle = "#c9975b"; c.fillRect(0, 0, w, h); c.fillStyle = "#e9d3a6"; c.fillRect(w / 2 - 18, 0, 36, h); c.fillStyle = "#fff"; c.fillRect(20, 96, 92, 76); c.fillStyle = "#111"; for (let i = 0; i < 9; i++) c.fillRect(28 + i * 9, 104, i % 3 ? 4 : 6, 34); c.fillRect(28, 148, 74, 6); c.fillRect(28, 160, 50, 6); });
      const side = mat("#c9975b"), front = new THREE.MeshToonMaterial({ map: parcelTex, gradientMap: side.gradientMap });
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.55, 0.5), [side, side, side, side, front, side]); b.position.y = 0.275; g.add(b); box(0.72, 0.02, 0.1, mat("#e9d3a6"), 0, 0.555, 0, g);
    },
    boxes(g) { const c = mat("#c9975b"), t = mat("#e9d3a6"); for (const [s, x, y, r] of [[0.95, 0, 0.45, 0.1], [0.75, 0.04, 1.2, -0.2], [0.7, 0.95, 0.33, 0.3]]) { const b = new THREE.Group(); b.position.set(x, y, 0); b.rotation.y = r; g.add(b); box(s, s * 0.9, s, c, 0, 0, 0, b); box(0.12, s * 0.91, s * 1.01, t, 0, 0, 0, b); } },
    cash(g) { for (let i = 0; i < 4; i++) box(0.46, 0.05, 0.22, mat(i % 2 ? "#7fc98f" : "#5fae72"), 0, 0.03 + i * 0.052, 0, g); box(0.1, 0.23, 0.235, mat("#fff"), 0, 0.12, 0, g); },
    bankbook(g) { box(0.34, 0.03, 0.46, mat("#24508c"), 0, 0.02, 0, g); box(0.2, 0.034, 0.07, basic("#ffd23f"), 0, 0.022, -0.08, g); },
    laptop(g) { box(0.7, 0.04, 0.46, mat("#9aa3b2"), 0, 0.02, 0, g); const l = new THREE.Group(); l.position.set(0, 0.03, -0.22); l.rotation.x = -0.25; g.add(l); box(0.7, 0.46, 0.03, mat("#9aa3b2"), 0, 0.23, 0, l); box(0.62, 0.38, 0.01, basic("#8ff0ff"), 0, 0.23, 0.02, l); },
    desk(g) { box(1.8, 0.08, 0.8, mat("#c98b4e"), 0, 0.78, 0, g); for (const x of [-0.8, 0.8]) box(0.08, 0.76, 0.7, mat("#8a5230"), x, 0.38, 0, g); },
    van(g) {
      const w = mat("#ffffff"), o = mat("#ff7a1a"), d = mat("#22252e");
      box(2.3, 1.6, 1.5, w, -0.4, 1.15, 0, g); box(1.0, 1.1, 1.46, w, 1.2, 0.9, 0, g); box(3.32, 0.24, 1.52, o, 0.04, 0.66, 0, g); box(0.5, 0.5, 1.48, mat("#8fd6ff"), 1.32, 1.2, 0, g);
      for (const x of [-0.95, 1.1]) for (const z of [-0.72, 0.72]) { const t = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.2, 18), d); t.rotation.x = PI / 2; t.position.set(x, 0.34, z); g.add(t); }
      const tx = canvasTex(512, 200, (c) => { c.fillStyle = "#fff"; c.fillRect(0, 0, 512, 200); c.fillStyle = "#ff7a1a"; c.font = "700 104px Kanit"; c.textAlign = "center"; c.fillText("ส่งไวบล็อก", 256, 130); });
      const p = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.72), new THREE.MeshBasicMaterial({ map: tx })); p.position.set(-0.4, 1.4, 0.76); g.add(p);
    },
    // ---- big cardboard pieces for the real cases
    tower(g) {
      const m = mat("#a8703f"), d = mat("#7f5230");
      for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) for (let i = 0; i < 9; i++) { const t = i / 8, r = 0.95 * Math.pow(1 - t, 1.7) + 0.1; box(0.2 - t * 0.08, 0.42, 0.2 - t * 0.08, m, x * r, 0.2 + i * 0.4, z * r, g); }
      for (const [y, w] of [[0.95, 1.7], [1.85, 0.95], [3.35, 0.5]]) box(w, 0.13, w, d, 0, y, 0, g);
      for (let i = 0; i < 6; i++) { const y = 1.15 + i * 0.36, r = 0.95 * Math.pow(1 - (y - 0.2) / 3.2, 1.7) + 0.1; for (const s of [-1, 1]) { const b = box(2.3 * r, 0.05, 0.05, d, 0, y, r, g); b.rotation.z = s * 0.35; } }
      box(0.16, 0.7, 0.16, m, 0, 3.7, 0, g); cyl(0.02, 0.03, 0.5, d, 4.25, g);
    },
    plane(g) {
      const w = mat("#ffffff"), b = mat("#2f6fd0"), k = mat("#22252e");
      box(3.4, 0.7, 0.7, w, 0, 1.0, 0, g); box(0.4, 0.5, 0.56, w, 1.85, 0.95, 0, g); box(3.42, 0.14, 0.72, b, 0, 0.92, 0, g); box(0.24, 0.2, 0.6, mat("#8fd6ff"), 1.78, 1.2, 0, g);
      box(0.9, 0.09, 3.6, b, 0.1, 0.82, 0, g); box(0.5, 0.95, 0.1, b, -1.6, 1.7, 0, g); box(0.45, 0.08, 1.4, b, -1.6, 1.25, 0, g);
      for (let i = 0; i < 7; i++) box(0.16, 0.18, 0.02, mat("#8fd6ff"), -1.1 + i * 0.36, 1.16, 0.355, g);
      for (const [x, z] of [[1.3, 0], [-0.4, 0.5], [-0.4, -0.5]]) { box(0.07, 0.4, 0.07, k, x, 0.45, z, g); const t = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.12, 14), k); t.rotation.x = PI / 2; t.position.set(x, 0.17, z); g.add(t); }
    },
    ship(g) {
      const h = mat("#8a5230"), d = mat("#5f3720"), s = mat("#fff6e0");
      box(2.8, 0.5, 1.0, h, 0, 0.45, 0, g); box(3.3, 0.25, 1.06, d, 0, 0.78, 0, g); box(0.7, 0.5, 1.0, h, -1.35, 1.1, 0, g); box(2.2, 0.3, 0.8, d, 0, 0.15, 0, g);
      for (const [x, y] of [[-0.55, 3.1], [0.7, 2.8]]) { cyl(0.05, 0.06, y, d, y / 2 + 0.7, g).position.x = x; box(0.08, 0.95, 1.5, s, x + 0.1, 2.0, 0, g).rotation.y = 0.9; box(0.08, 0.65, 1.1, s, x + 0.1, 2.95, 0, g).rotation.y = 0.9; }
      box(0.5, 0.28, 0.03, mat("#e3262f"), -0.28, 3.72, 0, g);
    },
    meeting(g) { // a big screen with a video call: four people, all a little too alike
      box(2.7, 1.9, 0.12, mat("#15161c"), 0, 1.75, 0, g); box(0.16, 0.8, 0.1, mat("#15161c"), 0, 0.4, 0, g); box(1.2, 0.08, 0.6, mat("#15161c"), 0, 0.05, 0, g);
      const tx = canvasTex(1000, 700, (c) => {
        c.fillStyle = "#101820"; c.fillRect(0, 0, 1000, 700);
        [["#5a7fd0", "#e6ae84"], ["#3fae72", "#f0bf95"], ["#ff7fae", "#eab892"], ["#ffb02e", "#d79d70"]].forEach(([shirt, skin], i) => {
          const x = 14 + (i % 2) * 490, y = 14 + (i > 1) * 340; c.save(); c.beginPath(); c.rect(x, y, 482, 332); c.clip(); c.fillStyle = "#dfe7f2"; c.fillRect(x, y, 482, 332);
          c.fillStyle = shirt; c.fillRect(x + 126, y + 236, 230, 110); c.fillStyle = skin; c.fillRect(x + 156, y + 66, 170, 176); c.fillStyle = "#2a1c14"; c.fillRect(x + 146, y + 46, 190, 46);
          c.fillStyle = "#111"; c.fillRect(x + 194, y + 136, 20, 32); c.fillRect(x + 268, y + 136, 20, 32); c.fillRect(x + 206, y + 198, 70, 12); c.restore();
        });
      });
      const p = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 1.7), new THREE.MeshBasicMaterial({ map: tx })); p.position.set(0, 1.75, 0.065); g.add(p);
    },
    deed(g) { // an official looking paper, faces +z
      const tx = canvasTex(300, 400, (c) => { c.fillStyle = "#fff3d0"; c.fillRect(0, 0, 300, 400); c.strokeStyle = "#a8703f"; c.lineWidth = 12; c.strokeRect(16, 16, 268, 368); c.fillStyle = "#5a3a20"; c.font = "700 46px Kanit"; c.textAlign = "center"; c.fillText("สัญญา", 150, 92); for (let i = 0; i < 5; i++) c.fillRect(52, 130 + i * 30, i === 4 ? 110 : 196, 9); c.fillStyle = "#d1232a"; c.beginPath(); c.arc(212, 312, 36, 0, 7); c.fill(); });
      box(0.42, 0.56, 0.02, mat("#fff3d0"), 0, -0.02, 0, g); const p = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.56), new THREE.MeshBasicMaterial({ map: tx })); p.position.set(0, -0.02, 0.012); g.add(p);
    },
  };
  return (id) => { const g = new THREE.Group(); g.name = "prop:" + id; make[id](g); return g; };
}
export const PROP_IDS = ["blackhat", "parcel", "boxes", "cash", "bankbook", "laptop", "van", "desk", "tower", "plane", "ship", "meeting", "deed"];
