import { Node3D } from 'draum';
import * as THREE from 'three';

/** Adds a waypoint and a stop to what its props gave it. */
export class Walker extends Node3D {
  waypoints = [];
  route = null;
  ready() {
    this.waypoints.push([this.waypoints.length, 0, 0]);
    this.route.stops.push([9, 9, 9]);
    this.tree.print(`${this.name} waypoints ${this.waypoints.length} stops ${this.route.stops.length}`);
  }
}

class Helper {
  n = 1;
}

/** A constant no node can change: kept as it is, not copied. */
export const RED = Object.freeze({ name: 'red', color: '#f00' });

/** Props that are not plain data, and one that is. */
export const SHARED = {
  geometry: new THREE.BoxGeometry(1, 1, 1),
  table: new Float32Array([1, 2, 3]),
  helper: new Helper(),
  pick: () => 7,
  nested: { list: [1, 2], deeper: { x: 1 } },
};

export class Kit extends Node3D {
  geometry = null;
  table = null;
  helper = null;
  pick = null;
  nested = null;
  team = null;
  ready() {
    const same = [this.geometry === SHARED.geometry, this.table === SHARED.table, this.helper === SHARED.helper, this.pick === SHARED.pick, this.team === RED];
    const n = this.nested;
    const copied = [n !== SHARED.nested, n.list !== SHARED.nested.list, n.deeper !== SHARED.nested.deeper, JSON.stringify(n) === JSON.stringify(SHARED.nested)];
    this.tree.print(`kit same ${same.join(' ')} copied ${copied.join(' ')}`);
  }
}

let starts = 0;
/** Reloads the scene once, at 0.5 s. */
export class Restarter extends Node3D {
  ready() {
    starts++;
    if (starts === 1) this.after(0.5, () => this.tree.reloadCurrentScene());
  }
}
