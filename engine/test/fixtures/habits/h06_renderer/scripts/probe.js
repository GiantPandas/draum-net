import { Node3D, print } from 'draum';
import * as THREE from 'three';
// Habit: the classic three.js boilerplate inside a script
export class Probe extends Node3D {
  loopFrames = 0;
  ready() {
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    document.body.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#ff00ff');
    const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
    camera.position.z = 5;
    const cube = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshNormalMaterial());
    scene.add(cube);
    renderer.setAnimationLoop(() => { this.loopFrames++; cube.rotation.y += 0.01; renderer.render(scene, camera); });
    print('canvases in page:', document.querySelectorAll('canvas').length, 'window', window.innerWidth, window.innerHeight);
  }
}
