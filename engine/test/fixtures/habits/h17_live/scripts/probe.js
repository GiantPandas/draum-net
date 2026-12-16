import { Node3D, print } from 'draum';
// Live vs headless: wall-clock habits side by side, written to the HUD
export class Probe extends Node3D {
  timeoutTick = -1; fetchTick = -1; rafFrames = 0; perfX = 0;
  ready() {
    this.t0 = performance.now();
    setTimeout(() => { this.timeoutTick = this.tree.tick; }, 1000);
    fetch(new URL('../data/level.json', import.meta.url)).then((r) => r.json()).then(() => { this.fetchTick = this.tree.tick; });
    const loop = () => { this.rafFrames++; requestAnimationFrame(loop); }; requestAnimationFrame(loop);
  }
  process() {
    this.perfX = (performance.now() - this.t0) / 1000;
    if (this.tree.tick % 6 === 0) this.tree.ui.set('#log',
      `tick ${this.tree.tick}  time ${this.tree.time.toFixed(2)}\nsetTimeout(1000) fired at tick ${this.timeoutTick}\nfetch resolved at tick ${this.fetchTick}\nrAF frames ${this.rafFrames}\nperformance.now elapsed ${this.perfX.toFixed(2)}`);
  }
}
