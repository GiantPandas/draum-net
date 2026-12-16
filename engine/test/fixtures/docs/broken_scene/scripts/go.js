import { Node3D } from 'draum';

/** Changes to level 2 at 0.2 s. */
export class Go extends Node3D {
  ready() {
    this.after(0.2, () => this.tree.changeScene('scenes/level2.scene.js'));
  }
}
