import * as THREE from 'three';

export const asset = { format: 1, type: 'prop', name: 'Three blocks' };

export default function build() {
  const g = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshStandardMaterial({ color: '#4a8' }));
    m.name = `block${i}`;
    m.position.set(i * 0.7, 0.25, 0);
    g.add(m);
  }
  return g;
}
