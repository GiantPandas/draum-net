import { Node3D, print } from 'draum';
import * as THREE from 'three';
// Habit: THREE.Clock for delta time and elapsed time
export class Probe extends Node3D {
  speed = 2;
  ready() { this.clock = new THREE.Clock(); }
  process(dt) {
    const delta = this.clock.getDelta();
    this.position.x += this.speed * delta;              // should be 2 m/s
    this.elapsedClock = +this.clock.elapsedTime.toFixed(4);
  }
}
