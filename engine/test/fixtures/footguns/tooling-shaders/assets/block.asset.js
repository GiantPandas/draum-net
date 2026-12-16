import * as THREE from 'three';

// A block for a crowd.
export const asset = { format: 1, type: 'prop', name: 'Block' };

export default function build() {
  const g = new THREE.Group();
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), new THREE.MeshStandardMaterial({ color: '#c84' }));
  m.name = 'body';
  m.position.y = 0.2;
  g.add(m);
  return g;
}
