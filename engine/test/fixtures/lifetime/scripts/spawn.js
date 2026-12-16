import { Node3D } from 'draum';
import * as THREE from 'three';

export class Enemy extends Node3D {}

// What the run let go, to check that the engine does not hold it (the test collects garbage and counts).
const refs = (window.lifetimeRefs = { enemy: [], raw: [], toast: [], pop: [] });

// Every tick: an enemy that it connects to, hears die and frees; an object in tree.scene and an element in the body
// that it adds and takes out again; a popup with a listener that it adds to the HUD and takes out again.
export class Spawner extends Node3D {
  died = 0;
  process() {
    const e = new Enemy();
    this.addChild(e);
    e.on('died', () => this.died++);
    e.emit('died');
    e.queueFree();
    const shot = new THREE.Object3D();
    this.tree.scene.add(shot);
    this.tree.scene.remove(shot);
    const toast = document.createElement('div');
    document.body.appendChild(toast);
    toast.remove();
    const pop = document.createElement('div');
    pop.payload = new Array(1000).fill(1);
    pop.addEventListener('animationend', () => pop.remove());
    this.tree.ui.root.appendChild(pop);
    pop.remove();
    refs.enemy.push(new WeakRef(e));
    refs.pop.push(new WeakRef(pop));
    refs.raw.push(new WeakRef(shot));
    refs.toast.push(new WeakRef(toast));
  }
}

// The bell leaves the tree at tick 10 and comes back at 15. Gone is freed while it is out, Stay after it is back: the
// bell rings at 20 and 30, so Stay hears it once and Gone never.
export class Relay extends Node3D {
  process() {
    const tick = this.tree.tick;
    if (tick === 10) {
      this.bell = this.$('Bell');
      this.removeChild(this.bell);
    }
    if (tick === 12) this.$('Gone').queueFree();
    if (tick === 15) this.addChild(this.bell);
    if (tick === 20 || tick === 30) this.bell.emit('ring');
    if (tick === 25) this.$('Stay').queueFree();
  }
}

export const heard = (window.lifetimeHeard = { Stay: 0, Gone: 0 });

export class Watcher extends Node3D {
  ready() {
    this.getParent().$('Bell').on('ring', () => heard[this.name]++);
  }
}
