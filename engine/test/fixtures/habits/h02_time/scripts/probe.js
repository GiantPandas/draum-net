import { Node3D, print } from 'draum';
// Habit: wall-clock timing with Date.now() / performance.now()
export class Probe extends Node3D {
  startedAt = 0;
  ready() {
    this.startedAt = performance.now();
    this.t0 = Date.now();
    this.lastShot = Date.now();
    this.shots = 0;
  }
  process(dt) {
    const elapsed = (performance.now() - this.startedAt) / 1000;   // seconds since start
    this.position.x = Math.sin(elapsed) * 3;                       // "bob left/right"
    if (Date.now() - this.lastShot > 200) { this.shots++; this.lastShot = Date.now(); }   // "fire every 200 ms"
    this.elapsedWall = +elapsed.toFixed(4);
    this.elapsedDate = (Date.now() - this.t0) / 1000;
  }
}
