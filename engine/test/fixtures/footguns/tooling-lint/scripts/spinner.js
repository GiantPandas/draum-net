import { Node3D } from 'draum';

// Hooks given as fields that hold a function, so `this` stays bound: the tree calls them as it calls methods.
export class Spinner extends Node3D {
  turns = 0;
  ready = () => {
    this.turns = 0;
  };
  physicsProcess = (dt) => {
    this.turns += dt;
  };
  process = () => {};
  exitTree = () => {};
}
