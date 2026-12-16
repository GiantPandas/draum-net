import { Node3D, print } from 'draum';
// Habit: Math.random() everywhere, including module scope
const MODULE_ROLL = Math.random();          // rolled at import time
export class Probe extends Node3D {
  ready() {
    this.position.x = Math.random() * 10 - 5;
    this.position.z = Math.random() * 10 - 5;
    this.treeRoll = this.tree.random.randf();
    this.moduleRoll = MODULE_ROLL;
    this.cryptoRoll = crypto.getRandomValues(new Uint32Array(1))[0];
    print('spawn', this.position.x.toFixed(4), this.position.z.toFixed(4), 'module', MODULE_ROLL.toFixed(4), 'tree', this.treeRoll.toFixed(4));
  }
  process() { if (Math.random() < 0.01) this.position.y += 0.1; }   // random drift
}
