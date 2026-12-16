import * as THREE from 'three';

export const asset = { format: 1, type: 'prop', name: 'Box' };
export const params = { size: { type: 'number', default: 0.5, min: 0.1, max: 2 } };

export default function build({ size }) {
  const g = new THREE.Group();
  const lid = new THREE.Group();
  lid.name = 'lid';
  lid.position.y = size;
  const m = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), new THREE.MeshStandardMaterial({ color: '#c84' }));
  m.name = 'body';
  m.position.y = size / 2;
  g.add(m, lid);
  return g;
}

export const clips = {
  open: { duration: 0.5, animate(root, t) { root.getObjectByName('lid').rotation.x = -t * 2; } },
};
