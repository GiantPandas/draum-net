// The rounds3d player, as a skap asset: a big sphere head with a little face, a jacket-coloured
// torso and four noodle limbs — the same simple silhouette the game's GLB rig wears, rebuilt as
// a plain three.js file. Faces +Z; origin at the feet; 1.6 m tall (PLAYER_H).
//
// Talk: the `mouth` mesh is the voice. The game scales it with the smoothed voice level (the
// avatar class does, exactly like the GLB rig's jaw hinge), so push-to-talk reads as the noodle
// opening its mouth. Cosmetics: the tintable materials carry the same names the game's skin
// recipes key on ("Jacket / tintable", "Body / tintable", "Nose / tintable", "Mouth / tintable"),
// and hats hang off the `head` bone.
//
// Clips mirror the GLB rig's set (idle/walk/sprint/crouch/jump/hold); bones start unrotated, so a
// rotation in a clip is the joint angle from the rest pose.
import * as THREE from 'three';
import { skeleton } from 'skap/kit';

export const asset = {
  format: 1,
  type: 'character',
  name: 'Noodle',
  tags: ['rounds3d', 'cartoon', 'blob', 'rigged', 'low-poly'],
  budget: { triangles: 4000, materials: 8 },
};

export const params = {
  height: { type: 'number', default: 1.6, min: 1.2, max: 2, step: 0.05, label: 'Height (m)' },
  body: { type: 'color', default: '#4a7bd0', label: 'Head and limbs' },
  jacket: { type: 'color', default: '#3a5f9e', label: 'Torso' },
  shoes: { type: 'color', default: '#2e3440', label: 'Shoes' },
  eyeStyle: { type: 'select', default: 'dot', options: ['dot', 'wink', 'happy', 'derp'], label: 'Eyes' },
  eyeColor: { type: 'color', default: '#232833', label: 'Eye colour' },
  blush: { type: 'boolean', default: true, label: 'Blush' },
};

// Everything below is drawn for a 1.6 m noodle and scaled by height / 1.6.
const REF = 1.6;
const TAU = Math.PI * 2;

/** The bones, in rest positions — `at` is each bone's head in the asset's space (the kit derives the
 *  parent-relative offsets itself). The head bone carries the face; arms and legs are single noodles. */
function rigSpec() {
  return {
    name: 'root', at: [0, 0, 0], children: [
      {
        name: 'body', at: [0, 0.62, 0], children: [
          { name: 'head', at: [0, 1.16, 0], tail: [0, 1.56, 0] },
          { name: 'arm-l', at: [0.27, 0.78, 0], tail: [0.33, 0.44, 0.03] },
          { name: 'arm-r', at: [-0.27, 0.78, 0], tail: [-0.33, 0.44, 0.03] },
          { name: 'leg-l', at: [0.11, 0.44, 0], tail: [0.11, 0.10, 0.02] },
          { name: 'leg-r', at: [-0.11, 0.44, 0], tail: [-0.11, 0.10, 0.02] },
        ],
      },
    ],
  };
}

/** A tapered noodle from a to b (bone-local), used for arms and legs. */
function noodle(a, b, r0, r1, seg = 8) {
  const A = new THREE.Vector3(...a);
  const dir = new THREE.Vector3(...b).sub(A);
  const g = new THREE.CylinderGeometry(r1, r0, dir.length(), seg);
  g.translate(0, dir.length() / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  return g.translate(A.x, A.y, A.z);
}

function ball(r, x, y, z, sx = 1, sy = 1, sz = 1, w = 14, h = 10) {
  return new THREE.SphereGeometry(r, w, h).scale(sx, sy, sz).translate(x, y, z);
}

/** One eye's geometry in the chosen style, at the head bone's local eye spot. `side` = +1 left, -1 right.
 *  dot: two round eyes · wink: left round, right a closed lid · happy: two curved lids · derp: one big, one small. */
function eyeGeo(style, side) {
  const x = side * 0.145, y = 0.075, z = 0.352;
  const closed = style === 'happy' || (style === 'wink' && side < 0);
  if (closed) {
    const g = new THREE.BoxGeometry(0.1, 0.028, 0.03);
    if (style === 'happy') g.rotateZ(side * 0.18);
    return g.translate(x, y, z);
  }
  const r = style === 'derp' && side < 0 ? 0.04 : 0.055;
  return ball(r, x, y, z, 1, style === 'derp' ? 1.15 : 1.15, 0.6, 10, 7);
}

export default function build({ height, body, jacket, shoes, eyeStyle, eyeColor, blush }) {
  const s = height / REF;
  const rig = skeleton(rigSpec());
  const root = new THREE.Group();
  root.name = 'noodle';
  root.scale.setScalar(s);
  root.add(rig.root);

  const mat = (name, color, extra = {}) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...extra });
    m.name = name;
    return m;
  };
  const mats = {
    body: mat('Body / tintable', body),
    jacket: mat('Jacket / tintable', jacket, { roughness: 0.55 }),
    nose: mat('Nose / tintable', '#f4e3c8', { roughness: 0.5 }),
    mouth: mat('Mouth / tintable', '#7a3b46', { roughness: 0.5 }),
    eyes: mat('Eyes', eyeColor, { roughness: 0.35 }),
    shoes: mat('Shoes', shoes, { roughness: 0.7 }),
    blush: mat('Blush', '#ff8fa3', { roughness: 0.8 }),
  };

  /** A plain mesh parented to a bone: rigid with it, no skinning needed for blocky-noodle parts. */
  const put = (bone, geometry, material, name) => {
    const m = new THREE.Mesh(geometry, material);
    m.name = name;
    m.castShadow = true;
    m.receiveShadow = true;
    rig.get(bone).add(m);
    return m;
  };

  // Torso: a slightly tall soft ball under the head.
  put('body', ball(0.27, 0, 0, 0, 1, 1.12, 0.92, 20, 12), mats.jacket, 'torso');

  // Head: the big sphere, with the whole face parented to it so it rides head motion.
  put('head', ball(0.4, 0, 0, 0, 1, 0.96, 0.98, 24, 16), mats.body, 'head-sphere');
  put('head', eyeGeo(eyeStyle, 1), mats.eyes, 'eye-l');
  put('head', eyeGeo(eyeStyle, -1), mats.eyes, 'eye-r');
  if (blush) {
    put('head', ball(0.06, 0.24, -0.03, 0.3, 1, 0.6, 0.4, 10, 7), mats.blush, 'blush-l');
    put('head', ball(0.06, -0.24, -0.03, 0.3, 1, 0.6, 0.4, 10, 7), mats.blush, 'blush-r');
  }
  put('head', ball(0.062, 0, -0.045, 0.395, 1, 0.85, 0.8, 10, 8), mats.nose, 'nose');
  // The mouth: a wide flat patch that the game stretches open with the voice level.
  put('head', ball(0.075, 0, -0.185, 0.352, 1, 0.42, 0.5, 12, 8), mats.mouth, 'mouth');

  // Arms: one noodle each, from the shoulder bone, with a round hand at the end.
  for (const [side, n] of [[1, 'l'], [-1, 'r']]) {
    put(`arm-${n}`, noodle([0, 0, 0], [side * 0.06, -0.34, 0.03], 0.048, 0.042), mats.body, `arm-${n}-noodle`);
    put(`arm-${n}`, ball(0.07, side * 0.06, -0.36, 0.035, 1, 0.9, 1, 10, 8), mats.body, `hand-${n}`);
  }
  // Legs: one noodle each with a little shoe.
  for (const [side, n] of [[1, 'l'], [-1, 'r']]) {
    put(`leg-${n}`, noodle([0, 0, 0], [0, -0.34, 0.01], 0.055, 0.05), mats.body, `leg-${n}-noodle`);
    put(`leg-${n}`, ball(0.085, 0, -0.387, 0.03, 1, 0.62, 1.35, 12, 8), mats.shoes, `shoe-${n}`);
  }

  return root;
}

// ---- clips: bones start unrotated, so a rotation here is the joint angle from the rest pose ----

const b = (root, n) => root.getObjectByName(n);

export const clips = {
  idle: {
    duration: 2.4,
    loop: true,
    animate(root, t) {
      const ph = (TAU * t) / 2.4;
      const breath = (1 - Math.cos(ph)) / 2;
      const sway = Math.sin(ph);
      b(root, 'body').position.y = 0.62 - 0.015 * breath;
      b(root, 'body').rotation.z = 0.02 * sway;
      b(root, 'head').rotation.y = 0.1 * Math.sin(ph * 0.5);
      b(root, 'head').rotation.z = -0.03 * sway;
      b(root, 'arm-l').rotation.z = 0.06 + 0.05 * breath;
      b(root, 'arm-r').rotation.z = -0.06 - 0.05 * breath;
    },
  },
  walk: {
    // In place: the game moves the actor, so planted feet do not slide as long as the cycle matches its speed.
    duration: 0.9,
    loop: true,
    animate(root, t) {
      const c = Math.cos(TAU * t);
      b(root, 'leg-l').rotation.x = 0.5 * c;
      b(root, 'leg-r').rotation.x = -0.5 * c;
      b(root, 'arm-l').rotation.x = -0.35 * c;
      b(root, 'arm-r').rotation.x = 0.35 * c;
      b(root, 'body').position.y = 0.62 + 0.02 * Math.abs(c);
      b(root, 'body').rotation.y = 0.07 * c;
      b(root, 'head').rotation.y = -0.06 * c;
    },
  },
  sprint: {
    duration: 0.62,
    loop: true,
    animate(root, t) {
      const c = Math.cos(TAU * t);
      b(root, 'leg-l').rotation.x = 0.85 * c;
      b(root, 'leg-r').rotation.x = -0.85 * c;
      b(root, 'arm-l').rotation.x = -0.6 * c;
      b(root, 'arm-r').rotation.x = 0.6 * c;
      b(root, 'body').rotation.x = 0.24; // lean into the run
      b(root, 'body').position.y = 0.6 + 0.03 * Math.abs(c);
    },
  },
  crouch: {
    duration: 0.1,
    animate(root) {
      b(root, 'body').position.y = 0.44;
      b(root, 'leg-l').rotation.z = 0.5;
      b(root, 'leg-r').rotation.z = -0.5;
      b(root, 'arm-l').rotation.z = 0.35;
      b(root, 'arm-r').rotation.z = -0.35;
      b(root, 'head').rotation.x = 0.12;
    },
  },
  jump: {
    duration: 0.1,
    animate(root) {
      b(root, 'body').position.y = 0.66;
      b(root, 'arm-l').rotation.x = -2.3;
      b(root, 'arm-r').rotation.x = -2.3;
      b(root, 'leg-l').rotation.x = -0.5;
      b(root, 'leg-r').rotation.x = -0.4;
    },
  },
  hold: {
    // Weapon up: both arms forward, like the GLB rig's HOLD_LIFT, for the arena's always-armed players.
    duration: 0.1,
    animate(root) {
      b(root, 'arm-l').rotation.x = -1.15;
      b(root, 'arm-r').rotation.x = -1.15;
      b(root, 'leg-l').rotation.x = 0.08;
      b(root, 'leg-r').rotation.x = -0.08;
    },
  },
};