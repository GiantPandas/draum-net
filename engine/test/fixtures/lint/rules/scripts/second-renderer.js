import { Node3D } from 'draum';
import * as THREE from 'three';

export class Draw extends Node3D {
  ready() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.target = new THREE.WebGLRenderTarget(256, 256);
    // habit-ok: second-renderer
    this.other = new THREE.WebGPURenderer();
  }
}
