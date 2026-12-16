import { Node3D, print } from 'draum';
import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';
// Habit: import three from a CDN
export class Probe extends Node3D {
  ready() {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.5), new THREE.MeshStandardMaterial({ color: 'orange' }));
    m.position.set(2, 0, 0);
    this.add(m);
    print('cdn THREE revision', THREE.REVISION);
  }
}
