import { Node3D } from 'draum';
import walker from '../scenes/walker.scene.js';

/** Makes a walker with a route of its own: the walker gets that object, not a copy, and adds its stop to it. */
export class Spawner extends Node3D {
  route = { name: 'mine', stops: [] };
  ready() {
    const w = walker.instantiate({ name: 'W3', route: this.route });
    this.addChild(w);
    this.tree.print(`spawned route shared ${w.route === this.route} stops ${this.route.stops.length}`);
  }
}
