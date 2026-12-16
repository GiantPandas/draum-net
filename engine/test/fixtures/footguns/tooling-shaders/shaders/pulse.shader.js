// An update() that throws the first time it runs.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Pulse' };

export default function material() {
  return new THREE.MeshStandardMaterial({ color: '#30a050' });
}

export function update(material, p, { time }) {
  material.emissiveIntensity = pulse.level(time.value);
}
