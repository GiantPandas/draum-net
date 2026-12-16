import { node, CollisionShape3D, MeshInstance3D } from 'draum';
import * as THREE from 'three';
import { Pillar } from '../scripts/pillar.js';

const stone = new THREE.MeshStandardMaterial({ color: '#a29a8c', roughness: 0.85, flatShading: true });
const cap = new THREE.MeshStandardMaterial({ color: '#7d776d', roughness: 0.9, flatShading: true });

// A 3.6 m stone column on a square plinth, standing on the floor (its node sits at floor level).
export default node(Pillar, { groups: ['pillar'] }, [
  node(CollisionShape3D, { shape: 'cylinder', radius: 1.15, height: 3.6, position: [0, 1.8, 0] }),
  node(MeshInstance3D, { name: 'Plinth', mesh: new THREE.BoxGeometry(2.6, 0.45, 2.6).translate(0, 0.225, 0), material: cap }),
  node(MeshInstance3D, { name: 'Shaft', mesh: new THREE.CylinderGeometry(0.82, 0.98, 2.8, 10).translate(0, 1.85, 0), material: stone }),
  node(MeshInstance3D, { name: 'Capital', mesh: new THREE.BoxGeometry(2.1, 0.4, 2.1).translate(0, 3.45, 0), material: cap }),
]);
