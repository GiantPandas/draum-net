import * as THREE from 'three';
import { skeleton, skinParts } from 'skap/kit';

// A two-bone figure for instancing tests: a body on the base bone and an arm that waves.
export const asset = { format: 1, type: 'character', name: 'Stick' };

export default function build() {
  const rig = skeleton({ name: 'base', at: [0, 0, 0], children: [{ name: 'arm', at: [0, 0.6, 0], tail: [0, 1.2, 0] }] });
  const body = skinParts(
    [
      { geometry: new THREE.BoxGeometry(0.3, 0.6, 0.3).translate(0, 0.3, 0), bone: 'base', color: '#7aa2d6' },
      { geometry: new THREE.BoxGeometry(0.12, 0.6, 0.12).translate(0, 0.9, 0), bone: 'arm', color: '#e0b25a' },
    ],
    rig,
  );
  body.name = 'body';
  const root = new THREE.Group();
  root.add(body);
  return root;
}

export const clips = {
  wave: {
    duration: 2,
    loop: true,
    animate(root, t) {
      root.getObjectByName('arm').rotation.z = Math.sin(t * Math.PI) * 0.8;
    },
  },
};
