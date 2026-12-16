import { Node3D, print } from 'draum';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
// Habit: GLTFLoader.load a .glb from the game folder, callback style
export class Probe extends Node3D {
  ready() {
    const loader = new GLTFLoader();
    loader.load('models/crate.glb',
      (gltf) => { gltf.scene.position.set(2, -0.5, 0); this.add(gltf.scene); this.loadedAt = this.tree.tick; print('glb loaded (page-relative) at tick', this.tree.tick); },
      undefined,
      (err) => print('glb page-relative error:', String(err.message || err)));
    loader.load(new URL('../models/crate.glb', import.meta.url).href,
      (gltf) => { gltf.scene.position.set(-2, -0.5, 0); this.add(gltf.scene); this.loadedAt2 = this.tree.tick; print('glb loaded (module-relative) at tick', this.tree.tick); },
      undefined,
      (err) => print('glb module-relative error:', String(err.message || err)));
  }
}
