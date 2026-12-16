import { Node3D, print } from 'draum';
// Habit: async ready() that fetches level data (module-relative URL this time)
export class Probe extends Node3D {
  loaded = false;
  async ready() {
    print('import.meta.url', import.meta.url, 'location', location.href);
    const url = new URL('../data/level.json', import.meta.url).href;
    const res = await fetch(url);
    print('fetch status', res.status, res.url);
    const data = await res.json();
    this.position.set(...data.spawn);
    this.loaded = true;
    this.loadedAtTick = this.tree.tick;
    print('level data applied at tick', this.tree.tick, 'time', this.tree.time.toFixed(3));
  }
  process() { if (this.loaded) this.position.x += 0.01; }
}
