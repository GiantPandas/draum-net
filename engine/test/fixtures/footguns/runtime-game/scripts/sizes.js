import { Node3D } from 'draum';
import * as THREE from 'three';

/**
 * Box sizes as a Vector3, null with fit, and { x, y, z }: each collider stays as it was built until its size changes,
 * a size set while the game runs counts from the next tick, and a bad one is reported once while physics goes on.
 */
export class SizeCheck extends Node3D {
  ticks = 0;
  kept = {};
  physicsProcess() {
    const n = (name) => this.$(`../${name}`);
    const print = (s) => this.tree.print(s);
    const top = () => this.tree.physics.raycast([-6, 10, 0], [-6, -10, 0])?.point.y.toFixed(2);
    const t = ++this.ticks;
    const shape = n('Pad').getChildren()[0];
    if (t === 2) this.kept = { floor: n('Floor')._colliders[0], slab: n('Slab')._colliders[0] };
    if (t === 10) shape.size = { x: 2, y: 3, z: 2 };
    if (t === 11) {
      print(`pad top ${top()}`);
      shape.size = new THREE.Vector3(2, 5, 2);
    }
    if (t === 12) {
      print(`pad top ${top()}`);
      shape.size.y = 7;
    }
    if (t === 13) {
      print(`pad top ${top()}`);
      this.kept.pad = n('Pad')._colliders[0];
      shape.size = [2, 1];
    }
    if (t === 200) {
      const k = this.kept;
      print(`kept floor ${n('Floor')._colliders[0] === k.floor} slab ${n('Slab')._colliders[0] === k.slab}`);
      print(`sleeping ${n('Box').sleeping} ${n('Box2').sleeping}`);
      print(`pad colliders ${n('Pad')._colliders.length} top ${top() ?? 'none'}`);
      print(`odd falling ${n('Odd').position.y < -20} colliders ${n('Odd')._colliders.length} ball falling ${n('Ball').position.y < -20}`);
    }
  }
}
