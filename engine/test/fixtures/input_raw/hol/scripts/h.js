import { Node3D } from 'draum';
// A score report to a slow server at tick 30, then the next level's data at tick 60.
export class Hol extends Node3D {
  levelAt = -1;
  reportAt = -1;
  process() {
    const t = this.tree.tick;
    if (t === 30) fetch('/slow/report', { method: 'POST', body: '{}' }).then(() => (this.reportAt = this.tree.tick), () => (this.reportAt = -2));
    if (t === 60) fetch('data/level.json').then((r) => r.json()).then(() => (this.levelAt = this.tree.tick));
  }
}
