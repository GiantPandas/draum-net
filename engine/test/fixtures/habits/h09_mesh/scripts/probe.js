import { Node3D, print } from 'draum';
import * as THREE from 'three';
// Habit: scene.add a mesh, then restart the level
export class Probe extends Node3D {
  ready() {
    const torus = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.15), new THREE.MeshStandardMaterial({ color: 0xffcc00 }));
    torus.name = 'Torus'; torus.position.set(-3 + this.tree.time * 4, 1, 0);
    this.tree.scene.add(torus);
    const n = []; this.tree.scene.traverse((o) => { if (o.name === 'Torus') n.push(o); });
    print('ready at', this.tree.time.toFixed(2), 'toruses in tree.scene:', n.length);
    if (this.tree.time < 0.5) this.tree.after(0.25, () => this.tree.reloadCurrentScene());
  }
}
