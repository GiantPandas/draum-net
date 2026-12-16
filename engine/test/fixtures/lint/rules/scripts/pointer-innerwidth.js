import { Node3D } from 'draum';

export class Aim extends Node3D {
  ready() {
    window.addEventListener('pointermove', (e) => {
      this.aimX = (e.clientX / window.innerWidth) * 2 - 1;
      // innerWidth as an aspect ratio is fine
      this.aspect = window.innerWidth / window.innerHeight;
      // habit-ok: pointer-innerwidth
      this.aimY = -(e.clientY / innerHeight) * 2 + 1;
    });
  }
}
