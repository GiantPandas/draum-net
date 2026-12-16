import { Node3D, print } from 'draum';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
// Habit: three/examples/jsm paths
export class Probe extends Node3D {
  ready() {
    const g = mergeGeometries([new RoundedBoxGeometry(1, 1, 1, 4, 0.2)]);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 'orange' }));
    m.position.set(2, 0, 0); this.add(m);
    print('rounded box ok; same three instance:', g instanceof THREE.BufferGeometry, new RoundedBoxGeometry() instanceof THREE.BoxGeometry);
  }
}
