import { getTree, Node3D, print } from 'draum';
import * as THREE from 'three';

let gen = 0;
let heard = 0;
let ticks = 0;
let once = 0;
let byes = 0;

// Wires itself up in its fields and constructor, before it is in the tree: what that starts has no owner and belongs
// to its scene, so the reload that made it (and cleaned up the old scene) keeps it, and so is what it writes in the
// HUD. What its exitTree adds and starts goes with the old scene.
export class Wired extends Node3D {
  beat = setInterval(() => ticks++, 50);
  constructor() {
    super();
    this.gen = gen++;
    window.addEventListener('wired-ping', () => heard++);
    const div = document.createElement('div');
    div.className = 'wired';
    document.body.appendChild(div);
    setTimeout(() => once++, 100);
    const wire = new THREE.Object3D();
    wire.name = 'Wire';
    getTree().scene.add(wire);
    const ui = getTree().ui;
    ui.set('#wired', `gen ${this.gen}`);
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = `hint of gen ${this.gen}`;
    ui.root.appendChild(hint);
  }
  exitTree() {
    const bye = document.createElement('div');
    bye.className = 'bye';
    document.body.appendChild(bye);
    const obj = new THREE.Object3D();
    obj.name = 'Bye';
    this.tree.scene.add(obj);
    setTimeout(() => byes++, 50);
  }
  ready() {
    const t = this.tree;
    const before = heard;
    window.dispatchEvent(new Event('wired-ping'));
    let wires = 0;
    t.scene.traverse((o) => {
      if (o.name === 'Wire') wires++;
    });
    const radio = t.find('Radio');
    const radioBefore = radio.heard;
    window.dispatchEvent(new Event('radio-ping'));
    let byeObjects = 0;
    t.scene.traverse((o) => {
      if (o.name === 'Bye') byeObjects++;
    });
    const hints = [...document.querySelectorAll('.hint')].map((h) => h.textContent).join(', ');
    print(`wired ${this.gen} at ${t.time.toFixed(2)}: heard ${heard - before} divs ${document.querySelectorAll('.wired').length} wires ${wires} radio heard ${radio.heard - radioBefore} bar ${!!document.querySelector('#radio-bar')}`);
    print(
      `wired ${this.gen} HUD: #wired ${t.ui.$('#wired').textContent} hints ${hints} station ${t.ui.$('#station').textContent} dial ${!!document.querySelector('#radio-dial')}` +
        ` | byes: divs ${document.querySelectorAll('.bye').length} objects ${byeObjects} timeouts ${byes}`,
    );
    t.after(0.3, () => {
      print(`wired ${this.gen} until ${t.time.toFixed(2)}: interval ${ticks} timeout ${once}`);
      ticks = 0;
      once = 0;
      if (this.gen < 2) t.reloadCurrentScene();
    });
  }
}
