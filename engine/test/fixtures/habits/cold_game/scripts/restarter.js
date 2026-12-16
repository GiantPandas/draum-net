import { Node3D, Input } from 'draum';

/** Keeps running while the tree is paused: restart starts the arena over after game over. */
export class Restarter extends Node3D {
  processMode = 'always';

  process() {
    if (this.tree.paused && Input.isActionJustPressed('restart')) {
      this.tree.paused = false;
      this.tree.reloadCurrentScene();
    }
  }
}
