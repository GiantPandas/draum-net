import { Node3D } from 'draum';

// Habit: wait a little with a loop on the clock.
export class Waiter extends Node3D {
  waited = 0;
  process() {
    const t0 = performance.now();
    while (performance.now() - t0 < 100) {}
    this.waited++;
  }
}

export class Counter extends Node3D {
  ticks = 0;
  process() {
    this.ticks++;
  }
}
