import { Node3D } from 'draum';

/**
 * Logs what reaches the game and at which tick: keydowns, the code after an await in the keydown listener, keyups,
 * and a load started at tick 20.
 */
export class Probe extends Node3D {
  log = '';

  ready() {
    const tree = this.tree;
    window.addEventListener('keydown', async (e) => {
      this.log += `down ${e.code} ${tree.tick}; `;
      await Promise.resolve();
      this.log += `after-await ${e.code}; `;
    });
    window.addEventListener('keyup', (e) => (this.log += `up ${e.code} ${tree.tick}; `));
  }

  process() {
    if (this.tree.tick !== 20) return;
    fetch('data/level.json').then(() => (this.log += `load ${this.tree.tick}; `));
  }
}
