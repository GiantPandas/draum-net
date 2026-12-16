import { Node3D } from 'draum';

export class Stall extends Node3D {
  stamps = [];
  queue = [];

  ready() {
    const end = performance.now() + 100;
    while (performance.now() < end) {}
    // the clock read in the body, not in the test
    for (let i = 0; i < 3; i++) this.stamps.push(Date.now());
    // new Date with arguments is a fixed date, not the clock
    for (let d = new Date(2026, 0, 1); d < new Date(2026, 1, 1); d.setDate(d.getDate() + 1)) this.stamps.push(d);
    let day = 1;
    while (new Date(2026, 0, day).getDay() !== 1) day++;
    // a frame budget: an empty queue ends the loop too
    const start = performance.now();
    while (this.queue.length > 0 && performance.now() - start < 4) this.queue.shift();
    while (performance.now() - start < 4) {
      if (!this.queue.length) break;
      this.queue.shift();
    }
    // habit-ok: busy-wait
    do {} while (Date.now() < end);
  }
}
