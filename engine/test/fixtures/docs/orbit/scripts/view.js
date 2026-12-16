import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Node3D } from 'draum';

/** A box to look at, and a raw camera that OrbitControls turns with a drag and moves with the wheel. */
export class View extends Node3D {
  ready() {
    this.cam = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 100);
    this.cam.position.set(0, 2, 8);
    this.add(this.cam);
    this.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: '#c0a060' })));
    this.add(new THREE.HemisphereLight('#ffffff', '#444444', 1));
    // the page passed renderer.domElement; here the canvas is this.tree.canvas
    this.controls = new OrbitControls(this.cam, this.tree.canvas);
  }

  process() {
    this.controls.update();
  }
}
