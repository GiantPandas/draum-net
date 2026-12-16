import { Node3D } from 'draum';

const removers = new WeakMap();

// Listens to the DOM itself, as plain three.js code does. A drag on the canvas turns the view: the canvas captures
// the pointer at the press, so the drag goes on over the HUD and ends at the release wherever it is. It also logs where
// clicks go, the keypress keys, auxclicks, hovers on the Buy button, pointerovers on the canvas and pinches.
export class Dom extends Node3D {
  yaw = 0;
  dragging = false;
  captures = 0;
  aim = 0;
  canvasClicks = 0;
  buys = 0;
  clickTargets = '';
  checked = false;
  keys = '';
  auxclicks = 0;
  hovers = 0;
  overs = 0;
  zoom = 0;
  pinches = 0;

  ready() {
    const tree = this.tree;
    const canvas = tree.canvas;
    const off = [];
    removers.set(this, off);
    const on = (target, type, fn) => {
      target.addEventListener(type, fn);
      off.push(() => target.removeEventListener(type, fn));
    };
    const buy = document.querySelector('.buy');
    on(canvas, 'pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      this.dragging = true;
      const r = canvas.getBoundingClientRect();
      this.aim = ((e.clientX - r.left) / r.width) * 2 - 1;
      tree.ui.set('#aim', this.aim.toFixed(6));
    });
    on(canvas, 'gotpointercapture', () => this.captures++);
    on(canvas, 'pointermove', (e) => {
      if (this.dragging) this.yaw += e.movementX;
    });
    on(canvas, 'pointerup', () => (this.dragging = false));
    on(canvas, 'click', () => this.canvasClicks++);
    on(buy, 'click', () => this.buys++);
    on(buy, 'mouseenter', () => this.hovers++);
    on(canvas, 'pointerover', () => this.overs++);
    on(window, 'click', (e) => (this.clickTargets += `${e.target.className || e.target.id || e.target.tagName} `));
    on(window, 'keypress', (e) => (this.keys += e.key));
    on(window, 'auxclick', () => this.auxclicks++);
    // as OrbitControls reads a trackpad pinch: a wheel event with ctrlKey
    on(canvas, 'wheel', (e) => {
      if (e.ctrlKey) {
        this.pinches++;
        this.zoom += e.deltaY * 10;
      } else this.zoom += e.deltaY;
    });
  }

  exitTree() {
    for (const f of removers.get(this) ?? []) f();
  }

  process() {
    this.checked = document.querySelector('.chk').checked;
  }
}
