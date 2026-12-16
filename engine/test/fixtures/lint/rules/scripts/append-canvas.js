import { Node3D } from 'draum';

export class Overlay extends Node3D {
  ready() {
    const canvas = document.createElement('canvas');
    document.body.appendChild(canvas);
    const label = document.createElement('div');
    document.body.appendChild(label);
    // habit-ok: append-canvas
    document.body.prepend(this.minimap.domElement);
  }
}
