import * as THREE from 'three';
// skap keeps an asset to its own folder: this import makes it broken, though the game can load it
import { size } from '../lib/shared.js';

export const asset = { format: 1, type: 'prop', name: 'Outside' };

export default function build() {
  const g = new THREE.Group();
  const m = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), new THREE.MeshStandardMaterial());
  m.position.y = size / 2;
  g.add(m);
  return g;
}
