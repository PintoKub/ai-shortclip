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
  };
  return (id) => { const g = new THREE.Group(); g.name = "prop:" + id; make[id](g); return g; };
}
export const PROP_IDS = ["blackhat", "parcel", "boxes", "cash", "bankbook", "laptop", "van", "desk"];
