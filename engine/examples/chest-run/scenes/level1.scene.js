// Level 1: about 70 m of grassy ground along +X with gaps, stone ledges, a moving lift, two checkpoints and the
// treasure chest at the end. The track is the plane z = 0; the camera looks at it from +Z.
import {
  node, Node3D, Asset, StaticBody3D, CollisionShape3D, MeshInstance3D, DirectionalLight3D, OmniLight3D, WorldEnvironment,
} from 'draum';
import * as THREE from 'three';
import { Level } from '../scripts/level.js';
import { Player } from '../scripts/player.js';
import { MovingPlatform } from '../scripts/moving_platform.js';
import { Chest } from '../scripts/chest.js';
import { FollowCamera } from '../scripts/follow_camera.js';
import coin from './coin.scene.js';
import checkpoint from './checkpoint.scene.js';

const grass = new THREE.MeshStandardMaterial({ color: '#3d8a2a', roughness: 0.95 });
const dirt = new THREE.MeshStandardMaterial({ color: '#7a4a2a', roughness: 1 });
const stone = new THREE.MeshStandardMaterial({ color: '#9a8f7e', roughness: 0.85 });
const stoneDark = new THREE.MeshStandardMaterial({ color: '#645c52', roughness: 0.9 });
const plank = new THREE.MeshStandardMaterial({ color: '#b5793d', roughness: 0.8 });
const iron = new THREE.MeshStandardMaterial({ color: '#4d4f57', metalness: 0.6, roughness: 0.45 });
const bark = new THREE.MeshStandardMaterial({ color: '#6b4429', roughness: 1 });
const leaves = new THREE.MeshStandardMaterial({ color: '#3f8f3a', roughness: 0.9, flatShading: true });
const leavesLight = new THREE.MeshStandardMaterial({ color: '#5aa845', roughness: 0.9, flatShading: true });
const hill = new THREE.MeshStandardMaterial({ color: '#5f9a5c', roughness: 1, flatShading: true });
const hillFar = new THREE.MeshStandardMaterial({ color: '#7fa79b', roughness: 1, flatShading: true });
const cloud = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, flatShading: true, emissive: '#ffffff', emissiveIntensity: 0.35 });
const rock = new THREE.MeshStandardMaterial({ color: '#8d8679', roughness: 0.95, flatShading: true });

const DEPTH = 4; // the ground's depth along Z
const BOTTOM = -8; // the ground blocks reach down below the water

/** A block of ground from x0 to x1 with its top at `top`: a dirt column with a grass cap. */
function ground(name, x0, x1, top = 0) {
  const w = x1 - x0;
  const h = top - BOTTOM;
  return node(StaticBody3D, { name, position: [(x0 + x1) / 2, (top + BOTTOM) / 2, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [w, h, DEPTH] }),
    node(MeshInstance3D, { mesh: new THREE.BoxGeometry(w, h - 0.35, DEPTH), material: dirt, position: [0, -0.175, 0] }),
    node(MeshInstance3D, { mesh: new THREE.BoxGeometry(w + 0.16, 0.35, DEPTH + 0.16), material: grass, position: [0, h / 2 - 0.175, 0] }),
  ]);
}

/** A floating stone ledge from x0 to x1 with its top at `top`. */
function ledge(name, x0, x1, top) {
  const w = x1 - x0;
  return node(StaticBody3D, { name, position: [(x0 + x1) / 2, top - 0.3, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [w, 0.6, 2.4] }),
    node(MeshInstance3D, { mesh: new THREE.BoxGeometry(w, 0.45, 2.4), material: stone, position: [0, 0.075, 0] }),
    node(MeshInstance3D, { mesh: new THREE.BoxGeometry(w - 0.3, 0.2, 2.1), material: stoneDark, position: [0, -0.22, 0] }),
  ]);
}

/** A low-poly tree standing on the ground at (x, z), `s` times the usual size. */
function tree(x, z, s = 1, light = false) {
  return node(Node3D, { name: 'Tree', position: [x, 0, z], scale: s }, [
    node(MeshInstance3D, { mesh: new THREE.CylinderGeometry(0.16, 0.24, 1.6, 7), material: bark, position: [0, 0.8, 0] }),
    node(MeshInstance3D, { mesh: new THREE.IcosahedronGeometry(1.1, 0), material: light ? leavesLight : leaves, position: [0, 2.3, 0] }),
    node(MeshInstance3D, { mesh: new THREE.IcosahedronGeometry(0.75, 0), material: light ? leaves : leavesLight, position: [0.35, 3.1, 0.1] }),
  ]);
}

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const blob = new THREE.IcosahedronGeometry(1, 1);

export default node(Level, { name: 'Level' }, [
  node(WorldEnvironment, {
    background: ['#5ea8e8', '#d8ecf7'],
    ambientColor: '#cfe3ff',
    groundColor: '#6b5a3a',
    ambientEnergy: 0.5,
    fog: { color: '#cfe6f5', near: 45, far: 160 },
    environment: 'studio',
    exposure: 1,
  }),
  // Sun from the upper left, in front of the track, so the knight's face side is lit and shadows fall back-right.
  node(DirectionalLight3D, { color: '#fff1da', energy: 1.8, shadows: true, shadowRange: 30, rotation: [-0.75, -0.6, 0] }),

  // ---- the track ----
  ground('Ground1', -8, 12),
  ground('Ground2', 15, 26),
  ground('Ground3', 29, 36),
  ground('Ground4', 44, 53),
  ground('Ground5', 56.5, 71),
  ground('WallStart', -11, -8, 6),
  ground('WallEnd', 71, 74, 6),

  ledge('Ledge1', 19, 22.5, 1.6),
  ledge('Ledge2', 30.5, 32.5, 1.4),
  ledge('Ledge3', 47, 49.5, 2.0),
  ledge('Ledge4', 59, 61, 3.0),

  // The lift across the wide gap (x 36–44): 3 m of planks sliding between x 38 and 42.
  node(MovingPlatform, { name: 'Lift', position: [38, -0.25, 0], travelX: 4, period: 4 }, [
    node(CollisionShape3D, { shape: 'box', size: [3, 0.5, 2.4] }),
    node(MeshInstance3D, { mesh: box(3, 0.36, 2.4), material: plank, position: [0, 0.07, 0] }),
    node(MeshInstance3D, { mesh: box(3.1, 0.14, 0.16), material: iron, position: [0, -0.15, 1.1] }),
    node(MeshInstance3D, { mesh: box(3.1, 0.14, 0.16), material: iron, position: [0, -0.15, -1.1] }),
  ]),

  // ---- coins ----
  node(coin, { name: 'Coin', position: [3, 1, 0] }),
  node(coin, { name: 'Coin', position: [5, 1, 0] }),
  node(coin, { name: 'Coin', position: [7, 1, 0] }),
  node(coin, { name: 'Coin', position: [13.5, 2.6, 0] }),
  node(coin, { name: 'Coin', position: [20, 2.6, 0] }),
  node(coin, { name: 'Coin', position: [21.5, 2.6, 0] }),
  node(coin, { name: 'Coin', position: [27.5, 2.6, 0] }),
  node(coin, { name: 'Coin', position: [31.5, 2.4, 0] }),
  node(coin, { name: 'Coin', position: [40, 1.6, 0] }),
  node(coin, { name: 'Coin', position: [48.2, 3.0, 0] }),
  node(coin, { name: 'Coin', position: [51, 1, 0] }),
  node(coin, { name: 'Coin', position: [54.7, 2.6, 0] }),
  node(coin, { name: 'Coin', position: [58, 1, 0] }),
  node(coin, { name: 'Coin', position: [60, 4.0, 0] }),

  // ---- checkpoints ----
  node(checkpoint, { name: 'Checkpoint1', position: [16.5, 0, 0] }),
  node(checkpoint, { name: 'Checkpoint2', position: [45.5, 0, 0] }),

  // ---- the goal ----
  node(Chest, { name: 'Chest', position: [65, 0, 0], mask: 2 }, [
    node(CollisionShape3D, { shape: 'box', size: [3, 3, 4], position: [0, 1.5, 0] }),
    node(Asset, { name: 'Model', src: 'assets/chest.asset.js', params: { width: 1.4, depth: 0.85, height: 0.65 }, position: [0.4, 0, 0], scale: 1.25 }),
    node(OmniLight3D, { name: 'Shine', color: '#ffd27a', energy: 2, range: 5, position: [0.4, 1.6, 1.2] }),
  ]),

  // ---- the knight ----
  node(Player, { name: 'Player', position: [0, 1, 0], layer: 2, stepHeight: 0.5 }, [
    node(CollisionShape3D, { shape: 'cylinder', radius: 0.4, height: 1.8 }),
    node(Asset, { name: 'Model', src: 'assets/knight.asset.js', position: [0, -0.9, 0], rotation: [0, Math.PI / 2, 0] }),
  ]),

  node(FollowCamera, { name: 'Camera', fov: 45 }),

  // ---- scenery (no collision) ----
  // 2 m squares, so the water shader's waves have vertices to lift
  node(MeshInstance3D, { name: 'Water', mesh: new THREE.PlaneGeometry(220, 80, 110, 40).rotateX(-Math.PI / 2), shader: 'shaders/water.shader.js', position: [30, -4.5, -20] }),
  tree(-4, -1.3, 1.1), tree(9, -1.4, 0.9, true), tree(23.5, -1.3, 1.2), tree(34.6, -1.2, 0.8, true),
  tree(51.5, -1.3, 1), tree(57.5, -1.4, 1.3, true), tree(68, -1.2, 1.1),
  node(MeshInstance3D, { name: 'Rock', mesh: blob, material: rock, position: [-2, 0.1, 1.2], scale: [0.6, 0.4, 0.5] }),
  node(MeshInstance3D, { name: 'Rock', mesh: blob, material: rock, position: [25, 0.1, -1.4], scale: [0.7, 0.5, 0.6] }),
  node(MeshInstance3D, { name: 'Rock', mesh: blob, material: rock, position: [53, 0.1, 1.3], scale: [0.5, 0.35, 0.45] }),
  // Hills behind the level, the far ones paler.
  node(MeshInstance3D, { name: 'Hill', mesh: blob, material: hill, position: [0, -6, -40], scale: [26, 16, 10] }),
  node(MeshInstance3D, { name: 'Hill', mesh: blob, material: hill, position: [38, -7, -45], scale: [30, 18, 10] }),
  node(MeshInstance3D, { name: 'Hill', mesh: blob, material: hill, position: [78, -6, -42], scale: [24, 15, 10] }),
  node(MeshInstance3D, { name: 'Hill', mesh: blob, material: hillFar, position: [18, -4, -70], scale: [36, 26, 10] }),
  node(MeshInstance3D, { name: 'Hill', mesh: blob, material: hillFar, position: [60, -4, -75], scale: [40, 30, 10] }),
  node(MeshInstance3D, { name: 'Cloud', mesh: blob, material: cloud, position: [6, 14, -30], scale: [4, 1.2, 1.5] }),
  node(MeshInstance3D, { name: 'Cloud', mesh: blob, material: cloud, position: [30, 16, -34], scale: [5, 1.4, 1.5] }),
  node(MeshInstance3D, { name: 'Cloud', mesh: blob, material: cloud, position: [55, 13, -30], scale: [3.5, 1.1, 1.5] }),
]);
