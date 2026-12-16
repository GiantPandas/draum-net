import { Node3D, print } from 'draum';
// Habit: update the HUD straight through the DOM; then restart the scene
export class Probe extends Node3D {
  ready() {
    print('ready at', this.tree.time.toFixed(2), '#coins =', document.querySelector('#coins').textContent, '| #msg divs in body:', document.querySelectorAll('#msg').length);
    if (this.tree.time > 0) return;
    this.tree.after(0.3, () => {
      
      const div = document.createElement('div'); div.id = 'msg'; div.textContent = 'HELLO FROM DOM';
      div.style.cssText = 'position:absolute;top:80px;left:24px;font:700 40px sans-serif;color:#fff';
      document.body.appendChild(div);
      this.tree.ui.set('#coins', '7');   // compare with the engine's own way afterwards? no: overwrite then reload
      
    });
    this.tree.after(0.6, () => this.tree.reloadCurrentScene());
  }
}
