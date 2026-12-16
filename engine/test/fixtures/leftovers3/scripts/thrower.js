import { Node3D } from 'draum';

export class Thrower extends Node3D {
  target = null;
  ready() {
    setTimeout(() => {
      this.target.x = 1;
    }, 100);
  }
  process() {
    if (this.tree.time >= 0.2) throw new Error('process broke');
  }
}
