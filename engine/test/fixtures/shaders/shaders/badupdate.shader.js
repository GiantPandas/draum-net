// An update() that throws once the game is half a second in.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Bad update' };

export default function material() {
  return new THREE.MeshStandardMaterial({ color: '#30a050' });
}

export function update(material, p, { time }) {
  if (time.value > 0.5) throw new Error('the pulse ran out');
}
