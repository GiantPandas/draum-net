import * as THREE from 'three';

export const asset = { format: 1, type: 'prop', name: 'One block' };

export default function build() {
  const g = new THREE.Group();
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshStandardMaterial({ color: '#c84' }));
  m.name = 'block0';
  m.position.y = 0.25;
  g.add(m);
  return g;
}
