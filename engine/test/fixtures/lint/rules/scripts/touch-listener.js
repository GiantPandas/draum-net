import { Node3D } from 'draum';

export class Tap extends Node3D {
  ready() {
    window.addEventListener('touchstart', (e) => this.tap(e));
    window.addEventListener('pointerdown', (e) => this.tap(e));
    // habit-ok: touch-listener
    document.addEventListener('touchend', () => {});
  }

  tap() {}
}
