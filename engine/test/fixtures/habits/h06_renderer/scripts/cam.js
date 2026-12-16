import { Node3D, print } from 'draum';
import * as THREE from 'three';
// Habit: make my own camera (no Camera3D in the scene) and point it at the box
export class CamProbe extends Node3D {
  ready() {
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
    camera.position.set(6, 2, 0);   // from the side: obviously different from a default view
    camera.lookAt(0, 1, 0);
    this.add(camera);
    this.cam = camera;
    print('own camera added; children of CamProbe:', this.children.length);
  }
}
