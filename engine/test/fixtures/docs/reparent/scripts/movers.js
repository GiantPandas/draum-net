import * as THREE from 'three';
import { Node3D, print } from 'draum';

/** In ready(): a raw mesh, a window key listener, an interval and a signal connection, each counted. */
export class Mover extends Node3D {
  /** Whether ready() makes its mesh only once. */
  guard = false;
  readies = 0;
  keys = 0;
  hits = 0;
  ticks = 0;
  ready() {
    this.readies++;
    if (!this.guard || !this.box) {
      this.box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
      this.add(this.box);
    }
    window.addEventListener('keydown', () => this.keys++);
    setInterval(() => this.ticks++, 100);
    this.on('hit', () => this.hits++);
  }
}

/** Moves Mover from A to B at 0.5 s (in one tick, or taken out then added back at 0.7 s), emits hit at 1 s. */
export class Boss extends Node3D {
  later = false;
  ready() {
    this.after(0.5, () => {
      this.mover = this.tree.find('Mover');
      if (this.later) this.mover.getParent().removeChild(this.mover);
      else this.tree.find('B').addChild(this.mover);
    });
    if (this.later) this.after(0.7, () => this.tree.find('B').addChild(this.mover));
    this.after(1, () => this.mover.emit('hit'));
    this.after(1.9, () => {
      const m = this.mover;
      const meshes = m.children.filter((c) => c.isMesh).length;
      print(`readies=${m.readies} keys=${m.keys} hits=${m.hits} ticks=${m.ticks} meshes=${meshes}`);
    });
  }
}
