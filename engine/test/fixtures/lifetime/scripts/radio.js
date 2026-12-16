import { getTree, Node3D } from 'draum';

// An autoload that wires itself up as it is made, in its fields and constructor: before it has an owner, so the
// tree gives what it starts, adds and writes in the HUD to it once it is added. It runs while the game is paused, so
// its interval does too.
export class Radio extends Node3D {
  processMode = 'always';
  heard = 0;
  beats = 0;
  beat = setInterval(() => this.beats++, 100);
  constructor() {
    super();
    window.addEventListener('radio-ping', () => this.heard++);
    const bar = document.createElement('div');
    bar.id = 'radio-bar';
    document.body.appendChild(bar);
    const ui = getTree().ui;
    ui.set('#station', 'tuned');
    const dial = document.createElement('div');
    dial.id = 'radio-dial';
    ui.root.appendChild(dial);
  }
}
