import * as THREE from 'three';

export const asset = { format: 1, type: 'prop', name: 'Good' };

export default function build() {
  const g = new THREE.Group();
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  m.name = 'body';
  m.position.y = 0.5;
  g.add(m);
  return g;
}
