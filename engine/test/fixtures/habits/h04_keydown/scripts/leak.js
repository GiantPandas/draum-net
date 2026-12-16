import { Node3D, print } from 'draum';
let handlerCalls = 0;
export class Leak extends Node3D {
  ready() {
    window.addEventListener('keydown', () => { handlerCalls++; });
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX' }));
    print('reload #', this.tree.tick, 'handlers fired by one synthetic key:', handlerCalls);
    if (this.tree.time < 1) this.tree.after(0.2, () => this.tree.reloadCurrentScene());
  }
}
