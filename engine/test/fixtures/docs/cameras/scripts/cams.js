import * as THREE from 'three';
import { Node3D, Camera3D } from 'draum';

/** Adds a raw camera at `at`. */
export class Raw extends Node3D {
  at = [1, 2, 3];
  ready() {
    this.cam = new THREE.PerspectiveCamera();
    this.cam.position.set(...this.at);
    this.add(this.cam);
  }
}

/** A raw camera, and a Camera3D added next to it at 0.5 s. */
export class AddsCamera3D extends Raw {
  ready() {
    super.ready();
    this.after(0.5, () => {
      const cam = new Camera3D();
      cam.name = 'LateCam';
      this.getParent().addChild(cam);
    });
  }
}

/** Frees the node named `target` at 0.5 s. */
export class Freer extends Node3D {
  target = '';
  ready() {
    this.after(0.5, () => this.tree.find(this.target).queueFree());
  }
}

/** A raw camera chosen with tree.camera, taken off the node at 0.5 s. */
export class RemovesCamera extends Raw {
  ready() {
    super.ready();
    this.tree.camera = this.cam;
    this.after(0.5, () => this.remove(this.cam));
  }
}

/** Sets `current = false` on the Camera3D named `target` at 0.5 s. */
export class Unsets extends Node3D {
  target = '';
  ready() {
    this.after(0.5, () => (this.tree.find(this.target).current = false));
  }
}

/** A raw camera chosen with tree.camera and never added to the scene, as a three.js page renders with one. */
export class Loose extends Node3D {
  ready() {
    this.cam = new THREE.PerspectiveCamera();
    this.cam.position.set(4, 5, 6);
    this.tree.camera = this.cam;
  }
}
