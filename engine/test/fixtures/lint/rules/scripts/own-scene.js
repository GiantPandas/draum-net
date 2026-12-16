import { Node3D } from 'draum';
import * as THREE from 'three';

export class World extends Node3D {
  ready() {
    const scene = new THREE.Scene();
    scene.add(new THREE.AxesHelper());
    this.tree.scene.add(new THREE.Group());
    // habit-ok: own-scene
    this.portal = new THREE.Scene();
  }
}
