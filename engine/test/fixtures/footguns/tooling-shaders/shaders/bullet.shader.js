import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Bullet' };
export const params = { color: '#ffee66' };

export default function material(p) {
  return new THREE.MeshBasicMaterial({ color: p.color });
}
