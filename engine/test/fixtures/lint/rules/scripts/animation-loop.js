import { Node3D } from 'draum';

export class Spin extends Node3D {
  ready() {
    const renderer = this.tree.host.renderer;
    renderer.setAnimationLoop(() => this.spin());
    // a frame callback the engine runs on its own clock
    requestAnimationFrame(() => this.spin());
    // habit-ok: animation-loop
    renderer.setAnimationLoop(null);
  }

  spin() {
    this.rotation.y += 0.01;
  }
}
