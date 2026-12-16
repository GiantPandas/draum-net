import * as THREE from 'three';

// a crate built around its centre, so half of it sits below y = 0: skap check warns about the base
export const asset = { format: 1, type: 'prop', name: 'Sunk crate' };

export default function build() {
  const g = new THREE.Group();
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: '#a73' }));
  m.name = 'body';
  g.add(m);
  return g;
}
