import { Node3D } from 'draum';

// Loads a save file and builds its part of the HUD after the await; then waits a moment on a timer and builds more.
export class Saver extends Node3D {
  async ready() {
    const r = await fetch('data/save.json');
    const d = await r.json();
    this.tree.ui.set('#saved', d.best);
    const panel = document.createElement('div');
    panel.id = 'save-panel';
    this.tree.ui.root.appendChild(panel);
    await new Promise((done) => setTimeout(done, 100));
    this.tree.ui.set('#slept', 'yes');
    const nap = document.createElement('div');
    nap.id = 'nap-panel';
    this.tree.ui.root.appendChild(nap);
  }
}
