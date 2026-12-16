import { Node3D, print } from 'draum';
// Habit: raw DOM keyboard input
const keys = {};
export class Probe extends Node3D {
  speed = 4;
  ready() {
    this.onDown = (e) => { keys[e.code] = true; };
    this.onUp = (e) => { keys[e.code] = false; };
    window.addEventListener('keydown', this.onDown);
    window.addEventListener('keyup', this.onUp);
    print('listeners added');
  }
  process(dt) {
    if (keys['KeyD'] || keys['ArrowRight']) this.position.x += this.speed * dt;
    if (keys['KeyA'] || keys['ArrowLeft']) this.position.x -= this.speed * dt;
  }
}
