// A rigged, low-poly stylised knight: plate armour bound rigidly to one bone per piece (skinParts), a tabard skinned
// smoothly to the hips and thighs (skin), a sword in the right hand and a heater shield on the left forearm.
// Faces +Z; the character's left (the "-l" bones) is +X. Clips: idle (breathing, sway) and walk (in place, 1 m/s).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasTexture, skeleton, skin, skinParts } from 'skap/kit';

export const asset = {
  format: 1,
  type: 'character',
  name: 'Knight',
  tags: ['medieval', 'fantasy', 'humanoid', 'rigged', 'low-poly'],
  budget: { triangles: 6000, materials: 3, texture: 256 },
};

export const params = {
  height: { type: 'number', default: 1.8, min: 1.5, max: 2.2, step: 0.05, label: 'Height (m)' },
  armour: { type: 'color', default: '#a7afb9', label: 'Armour' },
  trim: { type: 'color', default: '#c9a24c', label: 'Trim' },
  cloth: { type: 'color', default: '#2d4c94', label: 'Tabard and crest' },
  shield: { type: 'boolean', default: true, label: 'Shield' },
  crest: { type: 'boolean', default: true, label: 'Helmet crest' },
};

// Everything below is drawn for a 1.8 m knight and scaled by height / 1.8.
const REF = 1.8;
const HIPS_Y = 0.98;
const LEATHER = '#5b3b24';
const DARK = '#2c3037';
const shade = (hex, k) => `#${new THREE.Color(hex).multiplyScalar(k).getHexString()}`;

/** The bones (heads in the asset's space). side = +1 for the left (+X), -1 for the right. */
function rigSpec(s) {
  const at = (x, y, z) => [x * s, y * s, z * s];
  const arm = (side, n) => ({
    name: `upperarm-${n}`, at: at(0.22 * side, 1.45, 0), children: [{
      name: `forearm-${n}`, at: at(0.27 * side, 1.17, -0.022), children: [
        { name: `hand-${n}`, at: at(0.298 * side, 0.93, 0), tail: at(0.308 * side, 0.82, 0.008) },
      ],
    }],
  });
  const leg = (side, n) => ({
    name: `thigh-${n}`, at: at(0.1 * side, 0.92, 0), children: [{
      name: `shin-${n}`, at: at(0.11 * side, 0.5, 0.012), children: [
        { name: `foot-${n}`, at: at(0.11 * side, 0.09, -0.01), tail: at(0.11 * side, 0.03, 0.17) },
      ],
    }],
  });
  return {
    name: 'hips', at: at(0, HIPS_Y, 0), children: [
      {
        name: 'spine', at: at(0, 1.1, 0), children: [{
          name: 'chest', at: at(0, 1.26, 0), children: [
            { name: 'neck', at: at(0, 1.5, 0), children: [{ name: 'head', at: at(0, 1.58, 0), tail: at(0, 1.78, 0) }] },
            arm(1, 'l'),
            arm(-1, 'r'),
          ],
        }],
      },
      leg(1, 'l'),
      leg(-1, 'r'),
    ],
  };
}

// ---- geometry helpers (reference units, asset space) ----

/**
 * Hard edges for the low-poly look, baked into the normals so engines show it too. Drops zero-area triangles (a lathe
 * closed at radius 0 makes them), which would otherwise carry zero normals.
 */
function facet(g) {
  const flat = g.index ? g.toNonIndexed() : g;
  const p = flat.getAttribute('position');
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const keep = [];
  for (let t = 0; t < p.count; t += 3) {
    a.fromBufferAttribute(p, t);
    b.fromBufferAttribute(p, t + 1).sub(a);
    c.fromBufferAttribute(p, t + 2).sub(a);
    if (b.cross(c).lengthSq() > 1e-14) keep.push(t, t + 1, t + 2);
  }
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'uv']) {
    const src = flat.getAttribute(name);
    if (!src) continue;
    const dst = new Float32Array(keep.length * src.itemSize);
    keep.forEach((v, i) => {
      for (let k = 0; k < src.itemSize; k++) dst[i * src.itemSize + k] = src.array[v * src.itemSize + k];
    });
    out.setAttribute(name, new THREE.BufferAttribute(dst, src.itemSize));
  }
  out.computeVertexNormals();
  return out;
}

/** A tapered cylinder from point a (radius r0) to point b (radius r1). */
function limb(a, b, r0, r1, seg = 8) {
  const A = new THREE.Vector3(...a);
  const dir = new THREE.Vector3(...b).sub(A);
  const g = new THREE.CylinderGeometry(r1, r0, dir.length(), seg);
  g.translate(0, dir.length() / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  return g.translate(A.x, A.y, A.z);
}

/** A surface of revolution about Y from [radius, y] pairs (bottom to top), squashed front-to-back by sz. */
function lathe(points, seg = 10, sz = 1) {
  return new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), seg).scale(1, 1, sz);
}

function ball(r, x, y, z, sx = 1, sy = 1, sz = 1, w = 8, h = 6) {
  return new THREE.SphereGeometry(r, w, h).scale(sx, sy, sz).translate(x, y, z);
}

function box(w, h, d, x, y, z) {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, z);
}

/** A dome cap (the top of a sphere) for pauldron lames, tilted outward to the side. */
function dome(r, theta, x, y, z, tilt, sx = 1, sy = 1, sz = 1) {
  return new THREE.SphereGeometry(r, 10, 4, 0, Math.PI * 2, 0, theta)
    .scale(sx, sy, sz)
    .rotateZ(tilt)
    .translate(x, y, z);
}

/** A steel boot: flat sole on y = 0, high at the ankle, low and narrower at the toe. */
function sabaton(x) {
  const g = new THREE.BoxGeometry(1, 1, 1, 1, 1, 3);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i), v = p.getY(i), w = p.getZ(i) + 0.5; // w: 0 at the heel, 1 at the toe
    const z = -0.08 + w * 0.29;
    const top = 0.135 - 0.09 * w ** 1.4;
    const half = 0.058 - 0.016 * w ** 2;
    p.setXYZ(i, x + u * 2 * half, v < 0 ? 0 : top, z);
  }
  return g;
}

/** A tabard panel hanging from the belt to above the knees, curved round the body, 1.6 cm thick. */
function tabardPanel(back) {
  const g = new THREE.BoxGeometry(1, 1, 1, 6, 8, 1);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i), v = p.getY(i) + 0.5, w = p.getZ(i);
    const y = 0.5 + v * 0.56;
    const half = 0.175 - 0.03 * v;
    const x = u * 2 * half;
    const z = 0.185 - 0.04 * v - 1.1 * x * x + w * 0.016;
    p.setXYZ(i, x, y, z);
  }
  if (back) g.rotateY(Math.PI);
  return g;
}

/** The heater shield's outline, 0.46 m wide and 0.58 m tall, centred near its middle. */
function heaterShape(k = 1) {
  const s = new THREE.Shape();
  s.moveTo(-0.23 * k, 0.26 * k);
  s.lineTo(0.23 * k, 0.26 * k);
  s.lineTo(0.23 * k, 0.04 * k);
  s.quadraticCurveTo(0.22 * k, -0.2 * k, 0, -0.32 * k);
  s.quadraticCurveTo(-0.22 * k, -0.2 * k, -0.23 * k, 0.04 * k);
  s.closePath();
  return s;
}

/** Livery: the cloth colour with a trim cross and border, on the tabard and the shield. */
function livery(cloth, trim) {
  return canvasTexture(256, (ctx, n) => {
    ctx.fillStyle = cloth;
    ctx.fillRect(0, 0, n, n);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(n / 2, 0, n / 2, n); // a darker half for a quartered field
    ctx.fillStyle = trim;
    const b = n * 0.06;
    ctx.fillRect(0, 0, n, b);
    ctx.fillRect(0, n - b, n, b);
    ctx.fillRect(0, 0, b, n);
    ctx.fillRect(n - b, 0, b, n);
    ctx.fillRect(n * 0.43, b, n * 0.14, n - 2 * b); // the cross
    ctx.fillRect(b, n * 0.3, n - 2 * b, n * 0.12);
  });
}

export default function build({ height, armour, trim, cloth, shield, crest }) {
  const s = height / REF;
  const rig = skeleton(rigSpec(s));
  // The walk turns the pelvis and swings the legs; turning a thigh about Y first lets it undo that turn cleanly.
  for (const n of ['thigh-l', 'thigh-r']) rig.get(n).rotation.order = 'YXZ';
  const mail = shade(armour, 0.42);
  const knuckle = shade(armour, 0.6);
  const root = new THREE.Group();
  root.name = 'knight';

  const steel = new THREE.MeshStandardMaterial({ name: 'steel', vertexColors: true, metalness: 0.55, roughness: 0.38, side: THREE.DoubleSide });
  const fabric = new THREE.MeshStandardMaterial({ name: 'cloth', vertexColors: true, roughness: 0.85 });
  const heraldry = new THREE.MeshStandardMaterial({ name: 'livery', map: livery(cloth, trim), roughness: 0.8 });

  /** One named piece of the knight: [geometry, colour] pairs that all move rigidly with one bone. */
  const piece = (name, bone, material, pieces) => {
    const mesh = skinParts(
      pieces.map(([g, color]) => ({ geometry: facet(g).scale(s, s, s), bone, color })),
      rig,
      material,
    );
    mesh.name = name;
    root.add(mesh);
    return mesh;
  };

  // Torso. The breastplate is bound first, so it carries the bones (it is never switched off).
  piece('breastplate', 'chest', steel, [
    [lathe([[0.15, 1.12], [0.172, 1.2], [0.184, 1.3], [0.18, 1.38], [0.162, 1.445], [0.12, 1.49], [0.075, 1.505]], 12, 0.8), armour],
    [box(0.026, 0.3, 0.02, 0, 1.3, 0.142), trim],
    [lathe([[0.154, 1.115], [0.158, 1.14]], 12, 0.82), trim],
  ]);
  piece('gorget', 'neck', steel, [
    [lathe([[0.125, 1.46], [0.1, 1.49], [0.086, 1.52], [0.084, 1.565]], 10, 0.92), armour],
  ]);
  piece('helmet', 'head', steel, [
    [lathe([[0.112, 1.525], [0.122, 1.56], [0.126, 1.64], [0.124, 1.71], [0.11, 1.75], [0.078, 1.775], [0, 1.785]], 10, 1.08), armour],
    [box(0.07, 0.018, 0.03, 0.045, 1.665, 0.126), DARK],
    [box(0.07, 0.018, 0.03, -0.045, 1.665, 0.126), DARK],
    [box(0.024, 0.19, 0.02, 0, 1.635, 0.134), trim],
    [lathe([[0.127, 1.698], [0.127, 1.716]], 10, 1.09), trim],
  ]);
  if (crest) piece('crest', 'head', fabric, [[ball(1, 0, 1.77, -0.012, 0.02, 0.1, 0.112, 10, 6), cloth]]);
  piece('fauld', 'spine', steel, [
    [lathe([[0.15, 1.07], [0.158, 1.1], [0.152, 1.15]], 12, 0.82), armour],
  ]);
  piece('belt', 'hips', fabric, [
    [lathe([[0.158, 1.01], [0.162, 1.03], [0.16, 1.06]], 12, 0.84), LEATHER],
    [box(0.06, 0.05, 0.02, 0, 1.035, 0.136), trim],
  ]);
  piece('mail-skirt', 'hips', steel, [
    [lathe([[0.178, 0.86], [0.17, 0.95], [0.156, 1.04]], 12, 0.82), mail],
  ]);

  // The tabard bends with the hips and thighs: smooth automatic weights from those three bones only.
  const tabard = skin(
    mergeGeometries([facet(tabardPanel(false)), facet(tabardPanel(true))]).scale(s, s, s),
    rig,
    { only: ['hips', 'thigh-l', 'thigh-r'], material: heraldry },
  );
  tabard.name = 'tabard';
  root.add(tabard);

  for (const [side, n] of [[1, 'l'], [-1, 'r']]) {
    const x = (v) => v * side;
    piece(`pauldron-${n}`, `upperarm-${n}`, steel, [
      [dome(0.118, 1.3, x(0.235), 1.425, 0, -side * 0.45, 1.05, 0.85, 1), armour],
      [dome(0.105, 1.25, x(0.255), 1.37, 0, -side * 0.75, 1, 0.8, 0.95), armour],
      [limb([x(0.226), 1.41, 0], [x(0.266), 1.19, -0.018], 0.058, 0.054), armour],
    ]);
    piece(`vambrace-${n}`, `forearm-${n}`, steel, [
      [ball(0.062, x(0.27), 1.17, -0.026), armour],
      [limb([x(0.27), 1.16, -0.02], [x(0.297), 0.955, 0], 0.055, 0.048), armour],
    ]);
    piece(`gauntlet-${n}`, `hand-${n}`, steel, [
      [limb([x(0.297), 0.975, 0], [x(0.3), 0.905, 0.003], 0.05, 0.064), armour],
      [box(0.062, 0.09, 0.095, x(0.305), 0.865, 0.006), knuckle],
      [box(0.064, 0.03, 0.1, x(0.306), 0.89, 0.006), armour],
    ]);
    piece(`cuisse-${n}`, `thigh-${n}`, steel, [
      [limb([x(0.1), 0.9, 0.004], [x(0.11), 0.55, 0.012], 0.095, 0.076, 10), armour],
    ]);
    piece(`greave-${n}`, `shin-${n}`, steel, [
      [ball(0.07, x(0.11), 0.5, 0.032), armour],
      [ball(0.052, x(0.176), 0.5, 0.018, 0.35, 1, 1), trim],
      [lathe([[0.06, 0.11], [0.068, 0.25], [0.075, 0.36], [0.066, 0.47]], 10, 1.05).translate(x(0.11), 0, 0.006), armour],
    ]);
    piece(`sabaton-${n}`, `foot-${n}`, steel, [[sabaton(x(0.11)), armour]]);
  }

  // The sword: built along +Z about its grip, tipped 30 degrees down, in the right fist.
  const sword = [
    [new THREE.CylinderGeometry(0.016, 0.016, 0.13, 6).rotateX(Math.PI / 2), LEATHER],
    [ball(0.028, 0, 0, -0.085), trim],
    [box(0.034, 0.21, 0.03, 0, 0, 0.078), trim],
    [new THREE.CylinderGeometry(0.022, 0.029, 0.66, 4).translate(0, 0.33, 0).rotateX(Math.PI / 2).scale(0.28, 1, 1).translate(0, 0, 0.093), armour],
    [new THREE.CylinderGeometry(0, 0.022, 0.11, 4).translate(0, 0.055, 0).rotateX(Math.PI / 2).scale(0.28, 1, 1).translate(0, 0, 0.753), armour],
  ];
  piece('sword', 'hand-r', steel, sword.map(([g, c]) => [g.rotateX(Math.PI / 6).translate(-0.305, 0.868, 0.006), c]));

  if (shield) {
    // A heater shield strapped to the outside of the left forearm, its face turned out and a little forward.
    const place = (g) => g.rotateY((65 * Math.PI) / 180).translate(0.355, 1.05, 0.02);
    const face = new THREE.ExtrudeGeometry(heaterShape(), { depth: 0.024, bevelEnabled: false, curveSegments: 4 });
    const p = face.getAttribute('position');
    const uv = face.getAttribute('uv');
    for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + 0.23) / 0.46, (p.getY(i) + 0.32) / 0.58);
    piece('shield', 'forearm-l', heraldry, [[place(face)]]);
    const rimShape = heaterShape(1.04);
    rimShape.holes.push(heaterShape(0.93));
    piece('shield-rim', 'forearm-l', steel, [
      [place(new THREE.ExtrudeGeometry(rimShape, { depth: 0.04, bevelEnabled: false, curveSegments: 4 }).translate(0, 0, -0.008)), armour],
      [place(ball(0.05, 0, 0.0, 0.024, 1, 1, 0.5)), trim],
    ]);
  }
  return root;
}

// ---- clips: bones start unrotated, so a rotation here is the joint angle from the rest pose ----

const TAU = Math.PI * 2;
const THIGH = [0.42, 0.012]; // [drop, forward] from hip joint to knee at rest
const SHIN = [0.41, -0.022]; // [drop, forward] from knee to ankle at rest
const clamp = (v) => Math.max(-1, Math.min(1, v));

/** Two-bone IK in the leg's side view: bend thigh and knee so the ankle is dy below and dz ahead of the hip joint. */
function reach(b, n, dy, dz, s, pitch) {
  const a = Math.hypot(...THIGH) * s;
  const c = Math.hypot(...SHIN) * s;
  const d = Math.min(Math.hypot(dy, dz), (a + c) * 0.9999);
  const line = Math.atan2(dz, dy); // how far forward the hip→ankle line leans
  const atHip = Math.acos(clamp((a * a + d * d - c * c) / (2 * a * d)));
  const atAnkle = Math.acos(clamp((c * c + d * d - a * a) / (2 * c * d)));
  const thigh = b(`thigh-${n}`);
  const shin = b(`shin-${n}`);
  thigh.rotation.x = Math.atan2(THIGH[1], THIGH[0]) - (line + atHip); // the knee goes forward
  shin.rotation.x = Math.atan2(SHIN[1], SHIN[0]) - (line - atAnkle) - thigh.rotation.x;
  b(`foot-${n}`).rotation.x = pitch - thigh.rotation.x - shin.rotation.x; // flat on the ground, plus toe pitch
}

/** The hip joint of one leg in the asset's space, from the hips bone's current position and turn. */
function hipJoint(hips, sx, s) {
  const { y: yaw, z: tilt } = hips.rotation;
  const x = 0.1 * s * sx;
  const down = (0.92 - HIPS_Y) * s;
  const rx = x * Math.cos(tilt) - down * Math.sin(tilt);
  return {
    x: hips.position.x + rx * Math.cos(yaw),
    up: x * Math.sin(tilt) + down * Math.cos(tilt), // add hips.position.y
    z: -rx * Math.sin(yaw),
  };
}

/**
 * Pose both legs so each ankle lands where it is told ([name, side, ankle z, lift above the ground, toe pitch]), and
 * roll them under a hips bone that has moved sideways or tilted, so the feet stay flat and in line.
 */
function plant(b, s, legs) {
  const hips = b('hips');
  for (const [n, sx, z, lift, pitch] of legs) {
    const hip = hipJoint(hips, sx, s);
    const dy = hips.position.y + hip.up - (0.09 * s + lift);
    reach(b, n, dy, z - hip.z, s, pitch);
    const roll = -Math.asin(clamp((hip.x - 0.1 * s * sx) / dy));
    const thigh = b(`thigh-${n}`);
    thigh.rotation.y = -hips.rotation.y; // undo the pelvis turn, so the leg swings straight ahead
    thigh.rotation.z = roll - hips.rotation.z;
    b(`foot-${n}`).rotation.z = -roll;
  }
}

export const clips = {
  idle: {
    duration: 2.5,
    loop: true,
    animate(root, t, params) {
      const s = params.height / REF;
      const b = (n) => root.getObjectByName(n);
      const ph = (TAU * t) / 2.5;
      const breath = (1 - Math.cos(ph)) / 2; // 0 → 1 → 0
      const sway = Math.sin(ph);
      // Breathing: the chest lifts, the shoulders open, the knees give a little; the weight sways side to side.
      const hips = b('hips');
      hips.position.y = HIPS_Y * s - 0.01 * s * breath;
      hips.position.x = 0.015 * s * sway;
      hips.rotation.z = -0.012 * sway;
      plant(b, s, [['l', 1, -0.01 * s, 0, 0], ['r', -1, -0.01 * s, 0, 0]]);
      b('spine').rotation.z = 0.02 * sway;
      b('spine').rotation.x = -0.015 * breath;
      b('chest').rotation.x = -0.045 * breath;
      b('neck').rotation.x = 0.06 * breath;
      b('head').rotation.y = 0.12 * Math.sin(ph + 0.8);
      b('head').rotation.z = -0.01 * sway;
      b('upperarm-l').rotation.z = 0.04 * breath;
      b('upperarm-r').rotation.z = -0.04 * breath;
      b('forearm-l').rotation.x = -0.05 * breath;
      b('forearm-r').rotation.x = -0.08 * breath;
      b('hand-r').rotation.x = 0.06 * breath; // the sword tip dips as he breathes in
    },
  },
  walk: {
    // In place, 1 m/s: move the character along +Z at that speed in the game so the planted feet do not slide.
    duration: 1,
    loop: true,
    animate(root, t, params) {
      const s = params.height / REF;
      const b = (n) => root.getObjectByName(n);
      const STANCE = 0.55; // share of the cycle a foot is on the ground
      const R = 0.275 * s; // the foot travels ±R about the hip while planted (1 m/s × 0.55 s)
      const H = 0.09 * s; // swing foot lift
      const c = Math.cos(TAU * t); // +1 when the left foot lands
      const over = Math.cos(TAU * (t - STANCE / 2)); // +1 mid-way through the left foot's stance
      const hips = b('hips');
      hips.position.x = 0.02 * s * over; // the weight moves over the planted foot
      hips.rotation.z = 0.035 * over; // and the swing-side hip drops
      hips.rotation.y = -0.07 * c; // the pelvis turns with the forward leg

      const legs = [['l', 1, 0], ['r', -1, 0.5]].map(([n, sx, offset]) => {
        const q = (t + offset) % 1;
        const z0 = -0.01 * s; // the ankle's rest z
        if (q < STANCE) return [n, sx, z0 + R - (2 * R * q) / STANCE, 0, 0, true];
        const u = (q - STANCE) / (1 - STANCE);
        const pitch = 0.35 * Math.sin(Math.PI * u) * (1 - 1.6 * u); // toe down after push-off, up before the heel lands
        return [n, sx, z0 - R + R * (1 - Math.cos(Math.PI * u)), H * Math.sin(Math.PI * u), pitch, false];
      });
      // The hips ride as high as the planted leg(s) allow with the knee all but straight: up at mid-stance, down
      // when both feet are on the ground.
      const reachMax = 0.995 * (Math.hypot(...THIGH) + Math.hypot(...SHIN)) * s;
      let y = HIPS_Y * s;
      for (const [, sx, z, , , planted] of legs) {
        if (!planted) continue;
        const hip = hipJoint(hips, sx, s);
        y = Math.min(y, 0.09 * s + Math.sqrt(reachMax ** 2 - (z - hip.z) ** 2) - hip.up);
      }
      hips.position.y = y;
      plant(b, s, legs);

      b('spine').rotation.x = 0.05; // a slight forward lean
      b('spine').rotation.z = -0.025 * over;
      b('spine').rotation.y = 0.05 * c;
      b('chest').rotation.y = 0.06 * c; // the shoulders turn against the pelvis
      b('neck').rotation.x = -0.05;
      b('neck').rotation.y = -0.04 * c;
      // Arms swing against the legs; the sword arm less, and an elbow bends more as its arm comes forward.
      const left = -0.32 * c;
      const right = 0.22 * c;
      b('upperarm-l').rotation.x = -left;
      b('upperarm-r').rotation.x = -right;
      b('upperarm-l').rotation.z = 0.06;
      b('upperarm-r').rotation.z = -0.06;
      b('forearm-l').rotation.x = -(0.15 + 0.6 * Math.max(0, left));
      b('forearm-r').rotation.x = -(0.15 + 0.6 * Math.max(0, right));
    },
  },
};
