import { Node3D } from 'draum';

// a syntax error: the scene that imports this file does not load
export class Broken extends Node3D {
  ready() {
    let x = ;
  }
}
