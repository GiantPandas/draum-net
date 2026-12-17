// The rounds3d player, as a skap asset: ONE sphere with a little face and four noodle limbs with
// elbows and knees — no torso, no body: the sphere is the character. Same simple silhouette the
// game's GLB rig wears, rebuilt as a plain three.js file. Faces +Z; origin at the feet; 1.6 m tall.
//
// Talk: Pac-Man, friendslop-template style. The sphere splits into a cranium lid (skinned to the
// `jaw` bone) over a jawbowl (on the `head` bone); the game hinges the jaw with the smoothed voice
// level — exactly the GLB rig's jaw hinge — and the lid lifts like Pac-Man's mouth opening, with
// the complementary mouth ball showing through the wedge. Eyes, nose and blush ride the lid.
// Cosmetics: the tintable materials carry the names the game's skin recipes key on ("Body /
// tintable", "Nose / tintable", "Mouth / tintable"), and hats hang off the `jaw` bone so they ride
// the lid instead of floating where the head used to be.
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
 *  bone carries the sphere and the face; every limb is two noodles with a real elbow / knee joint
 *  between them (arm-l → forearm-l, leg-l → shin-l), straight at rest and bent by the clips. */
function rigSpec() {
  return {
    name: 'root', at: [0, 0, 0], children: [
      {
        name: 'body', at: [0, 0.62, 0], children: [
          { name: 'head', at: [0, HEAD_Y, 0], tail: [0, 1.5, 0], children: [
            { name: 'jaw', at: [0, HEAD_Y, 0], tail: [0, 1.45, 0] },
          ] },
          {
            name: 'arm-l', at: [0.35, 1.0, 0], children: [
              { name: 'forearm-l', at: [0.41, 0.66, 0.02], tail: [0.45, 0.36, 0.04] },
            ],
          },
          {
            name: 'arm-r', at: [-0.35, 1.0, 0], children: [
              { name: 'forearm-r', at: [-0.41, 0.66, 0.02], tail: [-0.45, 0.36, 0.04] },
            ],
          },
          {
            name: 'leg-l', at: [0.135, 0.74, 0], children: [
              { name: 'shin-l', at: [0.145, 0.42, 0.02], tail: [0.145, 0.1, 0.01] },
            ],
          },
          {
            name: 'leg-r', at: [-0.135, 0.74, 0], children: [
              { name: 'shin-r', at: [-0.145, 0.42, 0.02], tail: [-0.145, 0.1, 0.01] },
            ],
          },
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

  // The sphere IS the character, split friendslop-style: a cranium lid skinned to the `jaw` bone
  // over a jawbowl on the `head` bone. The voice hinges the jaw open like Pac-Man and the mouth
  // ball shows through the wedge; eyes, nose and blush ride the lid so they lift with it.
  const CRANIUM_THETA = Math.acos(-0.1 / 0.42); // split plane at local y = -0.10
  // The cranium (skinned) and the jawbowl meet at one theta. The bowl sits 0.5% inside the cranium's
  // radius: at grazing angles a sight line that clears the lid's rim lands on the bowl's surface
  // instead of slipping through the seam crack into the cavity (where the mouth ball shows). The
  // bowl stops exactly at the bottom pole, so nothing wraps around inside the sphere.
  const cranium = skin(
    new THREE.SphereGeometry(0.42, 24, 10, 0, TAU, 0, CRANIUM_THETA).scale(1, 0.96, 0.98).translate(0, HEAD_Y, 0),
    rig,
    { only: ['jaw'], material: mats.body },
  );
  cranium.name = 'cranium';
  cranium.castShadow = true;
  cranium.receiveShadow = true;
  root.add(cranium);
  put('head', new THREE.SphereGeometry(0.42, 24, 10, 0, TAU, CRANIUM_THETA, Math.PI - CRANIUM_THETA).scale(0.995, 0.9552, 0.9751), mats.body, 'jawbowl');
  // the mouth interior: a ball inside the head, showing through the wedge when the lid hinges open
  put('head', ball(0.28, 0, -0.12, 0.04, 1, 0.9, 1, 12, 8), mats.mouth, 'mouth-ball');
  put('jaw', eyeGeo(eyeStyle, 1), mats.eyes, 'eye-l');
  put('jaw', eyeGeo(eyeStyle, -1), mats.eyes, 'eye-r');
  if (blush) {
    put('jaw', ball(0.06, 0.26, -0.06, 0.31, 1, 0.6, 0.4, 10, 7), mats.blush, 'blush-l');
    put('jaw', ball(0.06, -0.26, -0.06, 0.31, 1, 0.6, 0.4, 10, 7), mats.blush, 'blush-r');
  }
  put('jaw', ball(0.062, 0, -0.04, 0.41, 1, 0.85, 0.8, 10, 8), mats.nose, 'nose');

  // Arms: two noodles per side — upper on the arm bone, forearm + hand on the forearm bone — so
  // the elbow is a joint the clips can bend, not a stick.
  for (const [side, n] of [[1, 'l'], [-1, 'r']]) {
    put(`arm-${n}`, noodle([0, 0, 0], [side * 0.06, -0.34, 0.02], 0.048, 0.044), mats.body, `arm-${n}-noodle`);
    put(`forearm-${n}`, noodle([0, 0, 0], [side * 0.04, -0.3, 0.02], 0.044, 0.04), mats.body, `forearm-${n}-noodle`);
    put(`forearm-${n}`, ball(0.07, side * 0.04, -0.32, 0.025, 1, 0.9, 1, 10, 8), mats.body, `hand-${n}`);
  }
  // Legs: two noodles per side with a knee between them and a little shoe at the ankle.
  for (const [side, n] of [[1, 'l'], [-1, 'r']]) {
    put(`leg-${n}`, noodle([0, 0, 0], [side * 0.01, -0.32, 0.02], 0.055, 0.05), mats.body, `leg-${n}-noodle`);
    put(`shin-${n}`, noodle([0, 0, 0], [0, -0.32, -0.01], 0.05, 0.046), mats.body, `shin-${n}-noodle`);
    put(`shin-${n}`, ball(0.085, 0, -0.367, 0.03, 1, 0.62, 1.35, 12, 8), mats.shoes, `shoe-${n}`);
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
      // elbows and knees carry a little bend at rest, so he never reads as a coat hanger
      b(root, 'forearm-l').rotation.x = -0.18;
      b(root, 'forearm-r').rotation.x = -0.18;
      b(root, 'shin-l').rotation.x = 0.1;
      b(root, 'shin-r').rotation.x = 0.1;
    },
  },
  walk: {
    // In place: the game moves the actor, so planted feet do not slide as long as the cycle matches its speed.
    duration: 0.9,
    loop: true,
    animate(root, t) {
      const c = Math.cos(TAU * t);
      const swing = Math.sin(TAU * t); // + while the left leg swings forward: the knee folds mid-swing
      b(root, 'leg-l').rotation.x = 0.5 * c;
      b(root, 'leg-r').rotation.x = -0.5 * c;
      b(root, 'shin-l').rotation.x = 0.2 + 0.7 * Math.max(0, swing);
      b(root, 'shin-r').rotation.x = 0.2 + 0.7 * Math.max(0, -swing);
      b(root, 'arm-l').rotation.x = -0.35 * c;
      b(root, 'arm-r').rotation.x = 0.35 * c;
      // elbows fold as the arms come forward, like a real stroll
      b(root, 'forearm-l').rotation.x = -(0.25 + 0.3 * Math.max(0, -c));
      b(root, 'forearm-r').rotation.x = -(0.25 + 0.3 * Math.max(0, c));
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
      const swing = Math.sin(TAU * t);
      b(root, 'leg-l').rotation.x = 0.85 * c;
      b(root, 'leg-r').rotation.x = -0.85 * c;
      b(root, 'shin-l').rotation.x = 0.4 + 0.9 * Math.max(0, swing);
      b(root, 'shin-r').rotation.x = 0.4 + 0.9 * Math.max(0, -swing);
      b(root, 'arm-l').rotation.x = -0.6 * c;
      b(root, 'arm-r').rotation.x = 0.6 * c;
      b(root, 'forearm-l').rotation.x = -(0.8 + 0.3 * Math.max(0, -c));
      b(root, 'forearm-r').rotation.x = -(0.8 + 0.3 * Math.max(0, c));
      b(root, 'body').rotation.x = 0.24; // lean into the run
      b(root, 'body').position.y = 0.6 + 0.03 * Math.abs(c);
    },
  },
  crouch: {
    duration: 0.1,
    animate(root) {
      b(root, 'body').position.y = 0.44;
      b(root, 'leg-l').rotation.x = -0.35;
      b(root, 'leg-r').rotation.x = -0.35;
      b(root, 'shin-l').rotation.x = 0.9; // knees fold deep
      b(root, 'shin-r').rotation.x = 0.9;
      b(root, 'leg-l').rotation.z = 0.3;
      b(root, 'leg-r').rotation.z = -0.3;
      b(root, 'forearm-l').rotation.x = -0.5;
      b(root, 'forearm-r').rotation.x = -0.5;
      b(root, 'head').rotation.x = 0.12;
    },
  },
  jump: {
    duration: 0.1,
    animate(root) {
      b(root, 'body').position.y = 0.66;
      b(root, 'arm-l').rotation.x = -2.3;
      b(root, 'arm-r').rotation.x = -2.3;
      b(root, 'forearm-l').rotation.x = -0.5;
      b(root, 'forearm-r').rotation.x = -0.5;
      b(root, 'leg-l').rotation.x = -0.5; // knees tuck up
      b(root, 'leg-r').rotation.x = -0.4;
      b(root, 'shin-l').rotation.x = 1.0;
      b(root, 'shin-r').rotation.x = 1.0;
    },
  },
  talk: {
    // A preview clip for the viewer's timeline: the voice hinge the game drives, cycled as
    // speech. The game never plays it — it hinges the jaw from the live voice level — but here
    // you can scrub the mouth open and closed like a puppet.
    duration: 1.2,
    loop: true,
    animate(root, t) {
      const w = 0.6 * Math.sin(TAU * t * 1.7) + 0.4 * Math.sin(TAU * t * 2.9 + 1.1);
      b(root, 'jaw').rotation.x = -Math.max(0, w) * 0.55; // open on the positive lobes: speech, not breathing
    },
  },
  hold: {
    // Weapon up: both arms forward with the elbows bent, like the GLB rig's HOLD_LIFT, for the
    // arena's always-armed players (the avatar adds the lift on top of the posed arms).
    duration: 0.1,
    animate(root) {
      b(root, 'arm-l').rotation.x = -1.15;
      b(root, 'arm-r').rotation.x = -1.15;
      b(root, 'forearm-l').rotation.x = -0.5;
      b(root, 'forearm-r').rotation.x = -0.5;
      b(root, 'leg-l').rotation.x = 0.08;
      b(root, 'leg-r').rotation.x = -0.08;
      b(root, 'shin-l').rotation.x = 0.15;
      b(root, 'shin-r').rotation.x = 0.15;
    },
  },
};