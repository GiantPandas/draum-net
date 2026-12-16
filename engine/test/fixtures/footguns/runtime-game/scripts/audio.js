import { Node3D } from 'draum';

/** Moves along x, 2 m a second. */
export class Mover extends Node3D {
  physicsProcess(dt) {
    this.position.x += 2 * dt;
  }
}

/** Asks for a misspelt sound twice, from two lines, and for one that game.js has. */
export class Noisy extends Node3D {
  ready() {
    this.tree.playSound('jmup');
    this.after(0.2, () => this.tree.playSound('jmup', { volume: 0.5 }));
    this.tree.playSound('coin');
  }
}
