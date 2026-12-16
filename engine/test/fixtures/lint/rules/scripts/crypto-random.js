import { Node3D } from 'draum';

export class Loot extends Node3D {
  bytes = new Uint8Array(4);

  ready() {
    this.id = crypto.randomUUID();
    this.roll = Math.random() + this.tree.random.randf();
    // habit-ok: crypto-random
    crypto.getRandomValues(this.bytes);
  }
}
