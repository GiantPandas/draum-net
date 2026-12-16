import { Node3D } from 'draum';

export class Loader extends Node3D {
  // an async ready() is fine: loads started here finish before tick 1
  async ready() {
    this.data = await (await fetch('data/level.json')).json();
  }

  async process(dt) {
    this.t = (this.t ?? 0) + dt;
  }
}

export class Saver extends Node3D {
  // habit-ok: async-hook
  async exitTree() {
    await fetch('data/level.json');
  }
}
