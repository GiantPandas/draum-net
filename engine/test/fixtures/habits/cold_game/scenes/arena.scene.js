import { node, Node3D, StaticBody3D, CollisionShape3D, MeshInstance3D, DirectionalLight3D, OmniLight3D, WorldEnvironment } from 'draum';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Arena } from '../scripts/arena.js';
import { Player } from '../scripts/player.js';
import { TopCamera } from '../scripts/top_camera.js';
import { Restarter } from '../scripts/restarter.js';
import crate from './crate.scene.js';

const wallMat = { color: '#5a6382', roughness: 0.8 };
const lineMat = { color: '#46507a', roughness: 0.9 };

// floor lines every 2 m: one merged three.js geometry, so one draw call
const lines = [];
for (let i = -6; i <= 6; i++) {
  lines.push(new THREE.BoxGeometry(0.05, 0.01, 26).translate(i * 2, 0, 0));
  lines.push(new THREE.BoxGeometry(26, 0.01, 0.05).translate(0, 0, i * 2));
}
const gridGeometry = mergeGeometries(lines);

export default node(Arena, { name: 'Arena' }, [
  node(WorldEnvironment, { background: ['#1b2140', '#0b0e1c'], ambientColor: '#8890c0', ambientEnergy: 0.8 }),
  node(DirectionalLight3D, { name: 'Sun', energy: 2.4, rotation: [-1.3, 0.35, 0] }),
  node(DirectionalLight3D, { name: 'Fill', energy: 1.3, color: '#9fb4ff', shadows: false, rotation: [-1.29, -1.02, 0] }),
  node(OmniLight3D, { name: 'CenterGlow', position: [0, 4, 0], color: '#7aa2ff', energy: 6, range: 14 }),

  node(MeshInstance3D, { name: 'Outside', position: [0, -0.02, 0], mesh: { shape: 'plane', size: [90, 90] }, material: { color: '#161a2e', roughness: 1 } }),
  node(StaticBody3D, { name: 'Floor', position: [0, -0.5, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [30, 1, 30] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [30, 1, 30] }, material: { color: '#2d3350', roughness: 0.95 } }),
    node(MeshInstance3D, { name: 'Ring', position: [0, 0.51, 0], mesh: { shape: 'torus', radius: 4, tube: 0.06 }, material: { color: '#4fd1ff', emissive: '#4fd1ff', emissiveIntensity: 0.8 }, shadows: false }),
    node(MeshInstance3D, { name: 'Inner', position: [0, 0.505, 0], mesh: { shape: 'plane', size: [26, 26] }, material: { color: '#363d5e', roughness: 0.9 } }),
    node(MeshInstance3D, { name: 'Grid', position: [0, 0.512, 0], mesh: gridGeometry, material: lineMat, shadows: false }),
  ]),
  node(StaticBody3D, { name: 'WallNorth', position: [0, 0.6, -14.5] }, [
    node(CollisionShape3D, { shape: 'box', size: [30, 1.2, 1] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [30, 1.2, 1] }, material: wallMat }),
  ]),
  node(StaticBody3D, { name: 'WallSouth', position: [0, 0.6, 14.5] }, [
    node(CollisionShape3D, { shape: 'box', size: [30, 1.2, 1] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [30, 1.2, 1] }, material: wallMat }),
  ]),
  node(StaticBody3D, { name: 'WallWest', position: [-14.5, 0.6, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [1, 1.2, 28] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [1, 1.2, 28] }, material: wallMat }),
  ]),
  node(StaticBody3D, { name: 'WallEast', position: [14.5, 0.6, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [1, 1.2, 28] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [1, 1.2, 28] }, material: wallMat }),
  ]),

  node(crate, { name: 'Crate1', position: [5, 0.5, 0] }),
  node(crate, { name: 'Crate2', position: [-5, 0.5, 1.5] }),
  node(crate, { name: 'Crate3', position: [-5, 0.5, 2.6] }),
  node(crate, { name: 'Crate4', position: [2, 0.5, -6] }),
  node(crate, { name: 'Crate5', position: [3.1, 0.5, -6.2] }),
  node(crate, { name: 'Crate6', position: [2.5, 1.5, -6.1] }),
  node(crate, { name: 'Crate7', position: [-7, 0.5, -7] }),
  node(crate, { name: 'Crate8', position: [7, 0.5, 7] }),
  node(crate, { name: 'Crate9', position: [-2, 0.5, 7] }),

  node(Player, { name: 'Player', position: [0, 0.8, 0], layer: 2, mask: 1 | 4 | 8 }, [
    node(CollisionShape3D, { shape: 'capsule', radius: 0.4, height: 1.6 }),
    node(Node3D, { name: 'Body' }, [
      node(MeshInstance3D, { name: 'Torso', mesh: { shape: 'capsule', radius: 0.4, height: 1.6 }, material: { color: '#3d8bff', roughness: 0.45 } }),
      node(MeshInstance3D, { name: 'Visor', position: [0, 0.4, 0.3], mesh: { shape: 'box', size: [0.55, 0.18, 0.2] }, material: { color: '#bff4ff', emissive: '#7fe8ff', emissiveIntensity: 1.2 } }),
      node(MeshInstance3D, { name: 'Gun', position: [0.32, 0.05, 0.45], mesh: { shape: 'box', size: [0.16, 0.16, 0.7] }, material: { color: '#262a33', metalness: 0.6, roughness: 0.4 } }),
    ]),
    node(OmniLight3D, { name: 'MuzzleFlash', position: [0, 0.4, 0], color: '#ffd27a', energy: 0, range: 6 }),
  ]),

  node(Node3D, { name: 'Enemies' }),
  node(TopCamera, { name: 'Camera', fov: 55 }),
  node(Restarter, { name: 'Restarter' }),
]);
