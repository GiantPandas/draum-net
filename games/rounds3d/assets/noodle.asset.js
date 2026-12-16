// The rounds3d player, as a skap asset: ONE sphere with a little face and four noodle limbs — no
// torso, no body: the sphere is the character. Same simple silhouette the game's GLB rig wears,
// rebuilt as a plain three.js file. Faces +Z; origin at the feet; 1.6 m tall (PLAYER_H).
//
// Talk: the `mouth` mesh is the voice. The game scales it with the smoothed voice level (the
// avatar class does, exactly like the GLB rig's jaw hinge), so push-to-talk reads as the noodle
// opening its mouth. Cosmetics: the tintable materials carry the same names the game's skin
// recipes key on ("Body / tintable", "Nose / tintable", "Mouth / tintable"), and hats hang off
// the `head` bone.
//
// The head sphere is a real SkinnedMesh bound to the rig (rigid weights on the head bone), so the
// character carries a skeleton the way skap expects; the face, arms and legs ride their bones.
//
// Clips mirror the GLB rig's set (idle/walk/sprint/crouch/jump/hold); bones start unrotated, so a
// rotation in a clip is the joint angle from the rest pose.
import * as THREE from 'three';
import { skeleton, skin } from 'skap/kit';

export const asset = {
  format: 1,
  type: 'character',
  name: 'Noodle',
  tags: ['rounds3d', 'cartoon', 'blob', 'rigged', 'low-poly'],
  budget: { triangles: 4000, materials: 7 },
};

export const params = {
  height: { type: 'number', default: 1.6, min: 1.2, max: 2, step: 0.05, label: 'Height (m)' },
  body: { type: 'color', default: '#4a7bd0', label: 'Sphere and limbs' },
  shoes: { type: 'color', default: '#2e3440', label: 'Shoes' },
  eyeStyle: { type: 'select', default: 'dot', options: ['dot', 'wink', 'happy', 'derp'], label: 'Eyes' },
  eyeColor: { type: 'color', default: '#232833', label: 'Eye colour' },
  blush: { type: 'boolean', default: true, label: 'Blush' },
};

// Everything below is drawn for a 1.6 m noodle and scaled by height / 1.6.
const REF = 1.6;
const TAU = Math.PI * 2;
const HEAD_Y = 1.1; // sphere centre: the whole character is this one ball

/** The bones, in rest positions — `at` is each bone's head in the asset's space (the kit derives the
 *  parent-relative offsets itself). `body` is an invisible hub the clips bob and crouch; the head
 *  bone carries the sphere and the face; arms and legs are single noodles. */
function rigSpec() {
  return {
    name: 'root', at: [0, 0, 0], children: [
      {
        name: 'body', at: [0, 0.62, 0], children: [
          { name: 'head', at: [0, HEAD_Y, 0], tail: [0, 1.5, 0] },
          { name: 'arm-l', at: [0.4, 1.0, 0], tail: [0.48, 0.62, 0.03] },
          { name: 'arm-r', at: [-0.4, 1.0, 0], tail: [-0.48, 0.62, 0.03] },
          { name: 'leg-l', at: [0.15, 0.74, 0], tail: [0.15, 0.12, 0.02] },
          { name: 'leg-r', at: [-0.15, 0.74, 0], tail: [-0.15, 0.12, 0.02] },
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
  const x = side * 0.15, y = 0.08, z = 0.37;
  const closed = style === 'happy' || (style === 'wink' && side < 0);
  if (closed) {
    const g = new THREE.BoxGeometry(0.1, 0.028, 0.03);
    if (style === 'happy') g.rotateZ(side * 0.18);
    return g.translate(x, y, z);
  }
  const r = style === 'derp' && side < 0 ? 0.04 : 0.055;
  return ball(r, x, y, z, 1, 1.15, 0.6, 10, 7);
}

export default function build({ height, body, shoes, eyeStyle, eyeColor, blush }) {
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
    nose: mat('Nose / tintable', '#f4e3c8', { roughness: 0.5 }),
    mouth: mat('Mouth / tintable', '#7a3b46', { roughness: 0.5 }),
    eyes: mat('Eyes', eyeColor, { roughness: 0.35 }),
    shoes: mat('Shoes', shoes, { roughness: 0.7 }),
    blush: mat('Blush', '#ff8fa3', { roughness: 0.8 }),
  };

  /** A plain mesh parented to a bone: rigid with it, no skinning needed for the little parts. */
  const put = (bone, geometry, material, name) => {
    const m = new THREE.Mesh(geometry, material);
    m.name = name;
    m.castShadow = true;
    m.receiveShadow = true;
    rig.get(bone).add(m);
    return m;
  };

  // The sphere IS the character: skinned to the rig so it carries a skeleton (rigid weights on the
  // head bone), with the whole face parented to that bone so it rides head motion.
  const head = skin(
    ball(0.42, 0, HEAD_Y, 0, 1, 0.96, 0.98, 24, 16),
    rig,
    { only: ['head'], material: mats.body },
  );
  head.name = 'head-sphere';
  head.castShadow = true;
  head.receiveShadow = true;
  root.add(head);
  put('head', eyeGeo(eyeStyle, 1), mats.eyes, 'eye-l');
  put('head', eyeGeo(eyeStyle, -1), mats.eyes, 'eye-r');
  if (blush) {
    put('head', ball(0.06, 0.26, -0.06, 0.31, 1, 0.6, 0.4, 10, 7), mats.blush, 'blush-l');
    put('head', ball(0.06, -0.26, -0.06, 0.31, 1, 0.6, 0.4, 10, 7), mats.blush, 'blush-r');
  }
  put('head', ball(0.062, 0, -0.04, 0.41, 1, 0.85, 0.8, 10, 8), mats.nose, 'nose');
  // The mouth: a wide flat patch that the game stretches open with the voice level.
  put('head', ball(0.075, 0, -0.18, 0.37, 1, 0.42, 0.5, 12, 8), mats.mouth, 'mouth');

  // Arms: one noodle each, from the shoulder bone, with a round hand at the end.
  for (const [side, n] of [[1, 'l'], [-1, 'r']]) {
    put(`arm-${n}`, noodle([0, 0, 0], [side * 0.08, -0.38, 0.03], 0.048, 0.042), mats.body, `arm-${n}-noodle`);
    put(`arm-${n}`, ball(0.07, side * 0.08, -0.4, 0.035, 1, 0.9, 1, 10, 8), mats.body, `hand-${n}`);
  }
  // Legs: one noodle each with a little shoe, hanging off the bottom of the sphere.
  for (const [side, n] of [[1, 'l'], [-1, 'r']]) {
    put(`leg-${n}`, noodle([0, 0, 0], [0, -0.62, 0.01], 0.055, 0.05), mats.body, `leg-${n}-noodle`);
    put(`leg-${n}`, ball(0.085, 0, -0.687, 0.03, 1, 0.62, 1.35, 12, 8), mats.shoes, `shoe-${n}`);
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