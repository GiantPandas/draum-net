import { Node3D } from 'draum';

// Listener options under the harness work as the browser's: signal, once, handleEvent objects added once, removal,
// and a bare addEventListener(…) call. A listener and a handler that throw at tick 3 name where they were added.
export class Options extends Node3D {
  n = 0;
  ready() {
    const ac = new AbortController();
    const obj = { handleEvent: () => (this.n += 10) };
    window.addEventListener('opt', () => this.n++, { signal: ac.signal });
    window.addEventListener('opt', () => this.n++, { once: true });
    window.addEventListener('opt', obj);
    window.addEventListener('opt', obj);
    window.dispatchEvent(new Event('opt'));
    ac.abort();
    window.dispatchEvent(new Event('opt'));
    window.removeEventListener('opt', obj);
    window.dispatchEvent(new Event('opt'));
    addEventListener('opt-bare', () => (this.n += 100));
    window.dispatchEvent(new Event('opt-bare'));
    window.addEventListener('boom', () => {
      throw new Error('listener boom');
    });
    this.on('bang', () => {
      throw new Error('handler bang');
    });
  }
  process() {
    if (this.tree.tick !== 3) return;
    window.dispatchEvent(new Event('boom'));
    this.emit('bang');
  }
}
