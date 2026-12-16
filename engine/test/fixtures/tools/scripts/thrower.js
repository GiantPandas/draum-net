import { Node3D } from 'draum';

/** Throws once, a little after the start. */
export class Thrower extends Node3D {
  physicsProcess() {
    if (this.tree.tick === 6) throw new Error('the thrower threw');
  }
}
