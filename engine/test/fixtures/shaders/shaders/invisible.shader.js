// Fully transparent: the preview draws nothing.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Invisible' };

export default function material() {
  return new THREE.MeshBasicMaterial({ color: '#ff0000', transparent: true, opacity: 0 });
}
