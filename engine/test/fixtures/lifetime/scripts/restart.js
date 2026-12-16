import { Node3D, print } from 'draum';

let gen = 0;
let ticks = 0;

// Dies 5 ticks in. Its one-shot shows "game over", counts State's ticks and waits for a key to restart: the listener and
// the connection belong to the scene, like the one-shot, so the key works and the next level does not count twice.
export class Fallen extends Node3D {
  ready() {
    this.t0 = this.tree.tick;
  }
  process() {
    if (this.tree.tick !== this.t0 + 5) return;
    const t = this.tree;
    this.queueFree();
    setTimeout(() => {
      print(`game over ${gen - 1}: press a key`);
      t.find('State').on('tick', () => ticks++);
      window.addEventListener('keydown', () => t.reloadCurrentScene(), { once: true });
    }, 100);
  }
}

// Presses a key 30 ticks in, three times.
export class Restart extends Node3D {
  ready() {
    print(`level ${gen} at ${this.tree.time.toFixed(2)}: ticks counted ${ticks}`);
    ticks = 0;
    gen++;
    this.t0 = this.tree.tick;
  }
  process() {
    if (this.tree.tick === this.t0 + 30 && gen <= 3) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r' }));
  }
}
