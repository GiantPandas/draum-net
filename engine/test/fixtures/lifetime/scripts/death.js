import { Node3D, print } from 'draum';

// Dies at 0.25 s and restarts the scene a second later from a setTimeout, which belongs to the scene and fires after
// the player is gone. Its this.after belongs to the player and never fires.
export class Hero extends Node3D {
  ready() {
    print(`death scene ready at ${this.tree.time.toFixed(2)}`);
    this.after(0.25, () => this.die());
  }
  die() {
    const tree = this.tree;
    this.queueFree();
    setTimeout(() => tree.reloadCurrentScene(), 1000);
    this.after(0.5, () => {
      print('this.after fired');
      tree.reloadCurrentScene();
    });
  }
}

// The same death, with the timeout reading this.tree, which is null once the player has left the tree.
export class Stale extends Node3D {
  ready() {
    this.after(0.25, () => this.die());
  }
  die() {
    this.queueFree();
    setTimeout(() => this.tree.reloadCurrentScene(), 1000);
  }
}
