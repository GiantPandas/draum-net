import { Node3D } from 'draum';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
// habit-ok: worker
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

export class Model extends Node3D {
  async ready() {
    const loader = new GLTFLoader();
    loader.setDRACOLoader(new DRACOLoader());
    loader.setKTX2Loader(new KTX2Loader());
    this.add((await loader.loadAsync('models/crate.glb')).scene);
  }
}
