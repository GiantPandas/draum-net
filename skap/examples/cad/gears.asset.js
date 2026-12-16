// Two meshing spur gears with involute teeth. Built in millimetres (units: 'mm').
import * as THREE from 'three';

export const asset = {
  format: 1,
  type: 'part',
  name: 'Spur gear pair',
  tags: ['printable', 'mechanism'],
  units: 'mm',
};

export const params = {
  teeth: { type: 'int', default: 18, min: 8, max: 80, label: 'Teeth (driver)' },
  ratio: { type: 'number', default: 2, min: 1, max: 4, step: 0.25, label: 'Ratio' },
  module: { type: 'number', default: 2, min: 0.5, max: 6, step: 0.25, label: 'Module (mm)' },
  thickness: { type: 'number', default: 8, min: 2, max: 30, step: 0.5 },
  bore: { type: 'number', default: 5, min: 0, max: 20, step: 0.5, label: 'Bore (mm)' },
  holes: { type: 'int', default: 5, min: 0, max: 8, label: 'Lightening holes' },
  colorA: { type: 'color', default: '#d4a24c' },
  colorB: { type: 'color', default: '#8f9aa8' },
};


const PRESSURE = THREE.MathUtils.degToRad(20);
const inv = (a) => Math.tan(a) - a;

/** The outline of a spur gear in the XY plane, with its bore and lightening holes. */
function gearShape(teeth, m, bore, holes) {
  const r = (m * teeth) / 2; // pitch radius
  const rb = r * Math.cos(PRESSURE); // base radius
  const ra = r + m; // tip
  const rf = Math.max(r - 1.25 * m, 0.5); // root
  const half = Math.PI / (2 * teeth) + inv(PRESSURE); // half tooth angle at the base circle
  const steps = 8;
  const pts = [];
  for (let i = 0; i < teeth; i++) {
    const c = (i * 2 * Math.PI) / teeth; // tooth centre
    // root, then up one flank, across the tip, down the other flank
    const flank = [];
    for (let s = 0; s <= steps; s++) {
      const rho = Math.max(rb, rf) + ((ra - Math.max(rb, rf)) * s) / steps;
      const a = half - inv(Math.acos(Math.min(1, rb / rho)));
      flank.push([rho, a]);
    }
    const gapStart = c - Math.PI / teeth;
    pts.push([rf, gapStart + (Math.PI / teeth - flank[0][1]) * 0.5]);
    if (rf < rb) pts.push([rf, c - flank[0][1]]);
    for (const [rho, a] of flank) pts.push([rho, c - a]);
    for (const [rho, a] of [...flank].reverse()) pts.push([rho, c + a]);
    if (rf < rb) pts.push([rf, c + flank[0][1]]);
  }
  const shape = new THREE.Shape(pts.map(([rho, a]) => new THREE.Vector2(rho * Math.cos(a), rho * Math.sin(a))));
  if (bore > 0) {
    const h = new THREE.Path();
    h.absarc(0, 0, bore / 2, 0, Math.PI * 2, true);
    shape.holes.push(h);
  }
  // Lightening holes between the hub and the rim, when there is room.
  const inner = bore / 2 + 2 * m + 2;
  const outer = rf - 2 * m;
  if (holes > 0 && outer - inner > 4) {
    const ringR = (inner + outer) / 2;
    const holeR = Math.min((outer - inner) / 2, ringR * Math.sin(Math.PI / holes) * 0.7);
    for (let i = 0; i < holes; i++) {
      const a = (i * 2 * Math.PI) / holes + Math.PI / holes;
      const h = new THREE.Path();
      h.absarc(ringR * Math.cos(a), ringR * Math.sin(a), holeR, 0, Math.PI * 2, true);
      shape.holes.push(h);
    }
  }
  return { shape, pitch: r, tip: ra };
}

function gear(name, teeth, m, thickness, bore, holes, color) {
  const { shape, pitch, tip } = gearShape(teeth, m, bore, holes);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 24 });
  geometry.rotateX(-Math.PI / 2); // lie flat: the shape's XY plane becomes XZ, thickness goes up
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, metalness: 0.6, roughness: 0.35 }));
  mesh.name = name;
  return { mesh, pitch, tip };
}

export default function build({ teeth, ratio, module: m, thickness, bore, holes, colorA, colorB }) {
  const root = new THREE.Group();
  root.name = 'gears';
  const teethB = Math.round(teeth * ratio);
  const a = gear('gear-a', teeth, m, thickness, bore, holes, colorA);
  const b = gear('gear-b', teethB, m, thickness, bore, holes, colorB);
  const centre = a.pitch + b.pitch;
  a.mesh.position.x = -centre / 2;
  b.mesh.position.x = centre / 2;
  // Gear A has a tooth pointing at B (angle 0); B must face A with a gap.
  b.mesh.userData.phase = teethB % 2 === 0 ? Math.PI / teethB : 0;
  b.mesh.rotation.y = b.mesh.userData.phase;
  a.mesh.userData.ratio = 1;
  b.mesh.userData.ratio = -teeth / teethB;
  root.add(a.mesh, b.mesh);

  for (const [g, x] of [[a, a.mesh.position.x], [b, b.mesh.position.x]]) {
    const axle = new THREE.Mesh(
      new THREE.CylinderGeometry(bore / 2, bore / 2, thickness * 3, 24),
      new THREE.MeshStandardMaterial({ color: '#3b3f46', metalness: 0.8, roughness: 0.3 }),
    );
    axle.name = `axle-${g.mesh.name.slice(-1)}`;
    axle.position.set(x, thickness * 1.5, 0); // stands on the ground, through both gears
    if (bore > 0) root.add(axle);
  }
  return root;
}

export const clips = {
  spin: {
    duration: 6,
    loop: true,
    animate(root, t) {
      const speed = Math.PI / 3; // driver: 60° per second
      for (const name of ['gear-a', 'gear-b']) {
        const g = root.getObjectByName(name);
        g.rotation.y = (g.userData.phase ?? 0) + speed * t * g.userData.ratio;
      }
    },
  },
};
