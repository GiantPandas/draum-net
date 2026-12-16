import { node, CollisionShape3D, MeshInstance3D, OmniLight3D } from 'draum';
import * as THREE from 'three';
import { Checkpoint } from '../scripts/checkpoint.js';

const stone = new THREE.MeshStandardMaterial({ color: '#8b8f99', roughness: 0.85 });
const pole = new THREE.MeshStandardMaterial({ color: '#d9d4c7', metalness: 0.3, roughness: 0.5 });
const red = new THREE.MeshStandardMaterial({ color: '#c8362c', roughness: 1, side: THREE.DoubleSide });
const green = new THREE.MeshStandardMaterial({ color: '#16a840', roughness: 1, side: THREE.DoubleSide });
const pennant = new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(0, 0.3), new THREE.Vector2(0.95, 0), new THREE.Vector2(0, -0.3)]));

// Placed on the ground (y = 0 is the ground's top). The pole stands behind the track so the knight passes in front.
export default node(Checkpoint, { groups: ['checkpoint'], mask: 2 }, [
  node(CollisionShape3D, { shape: 'box', size: [1.4, 4, 4], position: [0, 2, 0] }),
  node(MeshInstance3D, { name: 'Base', mesh: new THREE.CylinderGeometry(0.35, 0.45, 0.25, 12), material: stone, position: [0, 0.125, -1] }),
  node(MeshInstance3D, { name: 'Pole', mesh: new THREE.CylinderGeometry(0.06, 0.06, 3, 10), material: pole, position: [0, 1.5, -1] }),
  node(MeshInstance3D, { name: 'Knob', mesh: new THREE.SphereGeometry(0.11, 12, 8), material: pole, position: [0, 3.05, -1] }),
  // A pennant pointing +X: red low on the pole until the checkpoint is reached, then a green one runs up it.
  node(MeshInstance3D, { name: 'Flag', mesh: pennant, material: red, position: [0.06, 1.05, -1] }),
  node(MeshInstance3D, { name: 'FlagLit', mesh: pennant, material: green, position: [0.06, 1.05, -1], visible: false }),
  node(OmniLight3D, { name: 'Glow', color: '#7dff9a', energy: 0, range: 3.5, position: [0.3, 0.6, -0.3] }),
]);
