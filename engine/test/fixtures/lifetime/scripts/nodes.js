import { Node3D } from 'draum';

export const counts = { bullet: 0, mover: 0, rings: 0, heard: 0 };

// Its interval stops when it is freed at 0.35 s.
export class Bullet extends Node3D {
  ready() {
    setInterval(() => counts.bullet++, 100);
    this.after(0.35, () => this.queueFree());
  }
}

// Moves from A to B within a tick at 0.5 s and keeps its interval (ready runs again as it enters B).
export class Mover extends Node3D {
  started = false;
  ready() {
    if (this.started) return;
    this.started = true;
    setInterval(() => counts.mover++, 100);
  }
}

// Rings every tick.
export class Bell extends Node3D {
  process() {
    counts.rings++;
    this.emit('ring');
  }
}

// Listens to the bell until it frees itself at 0.2 s.
export class Ear extends Node3D {
  ready() {
    this.$('../Bell').on('ring', () => counts.heard++);
    this.after(0.2, () => this.queueFree());
  }
}

// Moves the mover at 0.5 s, changes to a scene that cannot be made at 1 s, and shows the counts.
export class Tally extends Node3D {
  bullet = 0;
  mover = 0;
  rings = 0;
  heard = 0;
  ticks = 0;
  process() {
    this.ticks++;
    if (this.tree.tick === 30) this.tree.find('B').addChild(this.tree.find('Mover'));
    if (this.tree.tick === 60) this.tree.changeScene('scenes/broken.scene.js');
    Object.assign(this, counts);
  }
}

// Throws as it is made.
export class Broken extends Node3D {
  constructor() {
    super();
    throw new Error('broken on purpose');
  }
}
