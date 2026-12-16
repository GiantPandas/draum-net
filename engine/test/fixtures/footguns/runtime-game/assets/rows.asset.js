import * as THREE from 'three';

export const asset = { format: 1, type: 'prop', name: 'Rows' };
export const params = { rows: { type: 'number', default: 2, min: 1, max: 10, step: 1 } };

/** A stack of `rows` slabs. */
export default function build({ rows }) {
  const g = new THREE.Group();
  for (let i = 0; i < rows; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 1), new THREE.MeshStandardMaterial({ color: '#68a' }));
    m.name = `row${i}`;
    m.position.y = 0.1 + i * 0.25;
    g.add(m);
  }
  return g;
}
