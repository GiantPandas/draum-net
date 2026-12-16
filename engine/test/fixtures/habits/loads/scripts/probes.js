import * as THREE from 'three';
import { Node3D, print } from 'draum';

// Loaded once while the game boots, so the load in Cached.ready() finds it in THREE.Cache.
THREE.Cache.enabled = true;
await new THREE.TextureLoader().loadAsync('images/dot.svg');

// Habit: fetch level data in the middle of the game.
export class MidFetch extends Node3D {
  fetchedAt = -1;
  spawn = null;
  process() {
    if (this.tree.tick !== 30) return;
    fetch('data/level.json')
      .then((r) => r.json())
      .then((d) => {
        this.spawn = d.spawn;
        this.fetchedAt = this.tree.tick;
        print('fetch applied at tick', this.tree.tick);
      });
  }
}

// Habit: an async ready() that waits on a timer, then rolls a number.
export class AsyncReady extends Node3D {
  firedAt = -1;
  setAt = -1;
  v = null;
  async ready() {
    await new Promise((r) =>
      setTimeout(() => {
        this.firedAt = this.tree.tick;
        r();
      }, 500),
    );
    this.v = Math.random();
    this.setAt = this.tree.tick;
    print('v set after the timer of tick', this.firedAt, 'v', this.v.toFixed(6));
  }
}

// Habit: a TextureLoader load of an image THREE.Cache already has.
export class Cached extends Node3D {
  loadedAt = -1;
  ready() {
    new THREE.TextureLoader().load('images/dot.svg', () => {
      this.loadedAt = this.tree.tick;
      print('cached texture loaded at tick', this.tree.tick);
    });
  }
}
