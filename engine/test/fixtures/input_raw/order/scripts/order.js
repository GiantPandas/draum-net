import { Node3D } from 'draum';

const removers = new WeakMap();

// A keydown listener from the start logs whether the level (asked for in ready) and the late data (asked for at tick
// 30) are in yet. The code after the late load builds for a while, so a key pressed meanwhile comes after it.
export class Order extends Node3D {
  loaded = false;
  late = false;
  lateAt = -1;
  log = '';

  ready() {
    const tree = this.tree;
    const fn = (e) => (this.log += `${e.code}@${tree.tick}:${this.loaded ? 'in' : 'out'}${this.late ? '+late' : ''} `);
    window.addEventListener('keydown', fn);
    removers.set(this, () => window.removeEventListener('keydown', fn));
    fetch('data/level.json')
      .then((r) => r.json())
      .then(() => (this.loaded = true));
  }

  exitTree() {
    removers.get(this)?.();
  }

  process() {
    if (this.tree.tick !== 30) return;
    fetch('data/late.json')
      .then((r) => r.json())
      .then(() => {
        console.log('building the late level');
        let x = 0;
        for (let i = 0; i < 2e8; i++) x += i & 1;
        this.late = x > 0;
        this.lateAt = this.tree.tick;
      });
  }
}
