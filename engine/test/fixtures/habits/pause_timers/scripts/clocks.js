import { Node3D } from 'draum';

// Pauses the tree in the tick at 1 s and lifts the pause in the tick at 2 s (it runs while paused: processMode 'always').
export class Pauser extends Node3D {
  process() {
    if (this.tree.tick === 60) this.tree.paused = true;
    if (this.tree.tick === 120) this.tree.paused = false;
  }
}

// A setTimeout, a setInterval, a tree.after and a requestAnimationFrame loop, each noting the ticks it ran at.
export class Clocks extends Node3D {
  timeoutAt = -1;
  afterAt = -1;
  intervals = [];
  frames = [];
  processed = 0;
  ready() {
    setTimeout(() => {
      this.timeoutAt = this.tree.tick;
    }, 1500);
    setInterval(() => {
      this.intervals.push(this.tree.tick);
    }, 250);
    this.tree.after(1.5, () => {
      this.afterAt = this.tree.tick;
    });
    const loop = () => {
      this.frames.push(this.tree.tick);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
  process() {
    this.processed++;
  }
}
