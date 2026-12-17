// The rounds3d sidearm, as a skap asset: a stylized energy blaster pistol — dark gunmetal slide,
// polymer grip, a cyan charge cell glowing through the slide's top window, gold-trimmed sights.
// Built for the hand: origin at the TOP of the grip (where the fist closes), barrel along +Z,
// up is +Y — the game mounts it on the rig's ik_hand_gun socket (which runs world-up at rest, so
// the avatar tilts the mount -90° about X) and floats it at the noodle's gun hand.
//
// Stylized on purpose: chunky proportions and an oversized cell read at third-person camera
// distance, where a realistic 9mm silhouette disappears. ~700 tris, three materials.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const asset = {
  format: 1,
  type: 'weapon',
  name: 'Blaster Pistol',
  tags: ['rounds3d', 'weapon', 'prop', 'low-poly', 'stylized'],
  budget: { triangles: 1400, materials: 3 },
};

const GUNMETAL = { color: '#2b2f36', roughness: 0.35, metalness: 0.65 };
const POLYMER = { color: '#1d2026', roughness: 0.75, metalness: 0.1 };

/** One box part: size [w,h,l], centre [x,y,z], optional [rx,ry,rz] rotation + material key. */
function box(parts, size, at, rot = null, mat = 'metal') {
  const g = new THREE.BoxGeometry(size[0], size[1], size[2]);
  if (rot) {
    g.rotateX(rot[0] ?? 0);
    g.rotateY(rot[1] ?? 0);
    g.rotateZ(rot[2] ?? 0);
  }
  g.translate(at[0], at[1], at[2]);
  parts[mat].push(g);
}

/** One cylinder part: radius, length along `axis` ('z' default), centre. */
function cyl(parts, r, len, at, axis = 'z', seg = 14, mat = 'metal') {
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  g.translate(at[0], at[1], at[2]);
  parts[mat].push(g);
}

export default function build() {
  // geometries merged per material: one mesh per material, the skap way (see the noodle's kit use)
  const parts = { metal: [], poly: [], cell: [] };

  // slide: the top slab, with a chamfer band under it (the "frame line" that catches light)
  box(parts, [0.052, 0.058, 0.26], [0, 0.028, 0.10]);
  box(parts, [0.056, 0.016, 0.20], [0, -0.006, 0.075], null, 'poly');
  // slide serrations: three shallow ribs at the rear, reading as texture at distance
  for (let i = 0; i < 3; i++) box(parts, [0.056, 0.040, 0.010], [0, 0.028, -0.015 - i * 0.016], null, 'poly');
  // dust cover / under-rail: narrows toward the muzzle
  box(parts, [0.040, 0.030, 0.14], [0, -0.020, 0.13]);
  // grip: raked back ~15°, polymer, with a mag base plate
  box(parts, [0.044, 0.115, 0.058], [0, -0.078, -0.048], [-0.26], 'poly');
  box(parts, [0.048, 0.016, 0.062], [0, -0.132, -0.062], [-0.26], 'metal');
  // barrel + muzzle brake: the business end, protruding past the slide
  cyl(parts, 0.016, 0.07, [0, 0.028, 0.245], 'z');
  cyl(parts, 0.024, 0.034, [0, 0.028, 0.268], 'z', 14, 'poly');
  // charge cell: glowing core through a top window in the slide, plus side portholes
  box(parts, [0.020, 0.012, 0.085], [0, 0.058, 0.10], null, 'cell');
  cyl(parts, 0.014, 0.056, [0, 0.028, 0.02], 'x', 12, 'cell');
  // sights: gold-trimmed post and notch — the one warm accent on a cold gun
  box(parts, [0.008, 0.020, 0.012], [0, 0.066, 0.215]);
  box(parts, [0.040, 0.016, 0.012], [0, 0.064, -0.005]);
  // trigger guard: a half torus under the frame, trigger blade inside it
  const guard = new THREE.TorusGeometry(0.030, 0.006, 8, 14, Math.PI);
  guard.rotateZ(Math.PI); // open side up, into the frame
  guard.rotateY(Math.PI / 2); // ring plane across the gun (X), arc hanging down
  guard.translate(0, -0.036, 0.028);
  parts.metal.push(guard);
  box(parts, [0.008, 0.026, 0.008], [0, -0.040, 0.020], [0.3]);

  const root = new THREE.Group();
  root.name = 'blaster-pistol';
  const mats = {
    metal: new THREE.MeshStandardMaterial({ ...GUNMETAL }),
    poly: new THREE.MeshStandardMaterial({ ...POLYMER }),
    cell: new THREE.MeshStandardMaterial({ color: '#0a2a33', roughness: 0.3, metalness: 0.2, emissive: '#35e0ff', emissiveIntensity: 1.6 }),
  };
  mats.metal.name = 'Gunmetal';
  mats.poly.name = 'Polymer';
  mats.cell.name = 'Charge cell';
  for (const key of Object.keys(parts)) {
    if (!parts[key].length) continue;
    const m = new THREE.Mesh(mergeGeometries(parts[key], false), mats[key]);
    m.name = `gun-${key}`;
    m.castShadow = true;
    root.add(m);
  }
  return root;
}