import { Node3D } from 'draum';
import arena from '../scenes/arena.scene.js';

export class Starter extends Node3D {
  ready() {
    this.after(0.2, () => this.tree.changeScene(arena));
  }
}
