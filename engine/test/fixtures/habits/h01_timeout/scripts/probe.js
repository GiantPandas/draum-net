import { Node3D, print } from 'draum';
// Habit: setTimeout / setInterval for delays and repeating events
export class Probe extends Node3D {
  ticks = 0;
  intervalCount = 0;
  ready() {
    setTimeout(() => {
      this.position.y = 4;              // "jump the box up after 1 second"
      print('setTimeout(1000) fired at game time', this.tree.time.toFixed(3));
    }, 1000);
    this._iv = setInterval(() => {
      this.intervalCount++;
      this.position.x += 0.5;           // "step right every 250 ms"
    }, 250);
  }
  process(dt) { this.ticks++; }
}
