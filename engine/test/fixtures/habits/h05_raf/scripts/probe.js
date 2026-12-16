import { Node3D, print } from 'draum';
// Habit: drive animation from requestAnimationFrame
export class Probe extends Node3D {
  rafFrames = 0;
  ready() {
    const loop = () => {
      this.rafFrames++;
      this.rotation.y += 0.02;           // spin a bit each frame
      this.position.x += 0.01;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
}
