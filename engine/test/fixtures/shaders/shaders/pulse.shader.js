// update(): the glow follows game time every frame, with a flicker from Math.random that is the same every run.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Pulse' };
export const params = { color: '#40c0ff', rate: 2 };

export default function material(p) {
  return new THREE.MeshStandardMaterial({ color: '#202020', emissive: p.color, emissiveIntensity: 0 });
}

export function update(material, p, { time, dt }) {
  material.emissiveIntensity = 0.5 + 0.5 * Math.sin(time.value * p.rate * Math.PI) + Math.random() * 0.01;
  material.userData.dt = dt;
}
