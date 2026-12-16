import { Node3D } from 'draum';

let lives = 0;
/** Dies 0.3 s after each start, twice, and restarts its scene each time. */
export class Dier extends Node3D {
  ready() {
    lives++;
    this.tree.print(`arena start ${lives}`);
    if (lives < 3) this.after(0.3, () => this.tree.reloadCurrentScene());
  }
}
