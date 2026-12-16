import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Node3D } from 'draum';

const keys = {};
const GEM_COUNT = 4 + Math.floor(Math.random() * 4); // at module scope: the same count on every load

export class Arena extends Node3D {
  speed = 4;
  score = 0;
  timeLeft = 20;
  crate = null;

  ready() {
    this.cam = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 100);
    this.cam.position.set(0, 9, 11);
    this.cam.lookAt(0, 0, 0);
    this.add(this.cam);

    this.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.5));
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(5, 10, 5);
    this.add(sun);

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshStandardMaterial({ color: 0x3a7d44 }));
    ground.rotation.x = -Math.PI / 2;
    this.add(ground);

    this.player = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xffcc00 }));
    this.player.position.y = 0.5;
    this.add(this.player);

    this.gems = new THREE.Group();
    for (let i = 0; i < GEM_COUNT; i++) {
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.4), new THREE.MeshStandardMaterial({ color: 0x44ddff }));
      gem.position.set(Math.random() * 16 - 8, 0.5, Math.random() * 16 - 8); // in ready(): follows --seed
      this.gems.add(gem);
    }
    this.add(this.gems);

    new GLTFLoader().load('models/crate.glb', (gltf) => {
      gltf.scene.position.set(-6, 0, -6);
      this.add(gltf.scene);
      this.crate = gltf.scene;
    });

    window.addEventListener('keydown', (e) => { keys[e.code] = true; });
    window.addEventListener('keyup', (e) => { keys[e.code] = false; });
    document.getElementById('again').addEventListener('click', () => this.tree.reloadCurrentScene());

    this.clock = new THREE.Clock();
    const countdown = setInterval(() => {
      this.timeLeft--;
      document.getElementById('time').textContent = this.timeLeft;
      if (this.timeLeft === 0) clearInterval(countdown);
    }, 1000);
    setTimeout(() => this.player.material.color.set(0xff8800), 2000);
  }

  process() {
    const dt = this.clock.getDelta();
    if (this.timeLeft === 0) return;
    const p = this.player.position;
    if (keys.ArrowRight) p.x += this.speed * dt;
    if (keys.ArrowLeft) p.x -= this.speed * dt;
    if (keys.ArrowDown) p.z += this.speed * dt;
    if (keys.ArrowUp) p.z -= this.speed * dt;
    for (const gem of this.gems.children) {
      gem.rotation.y += dt * 2;
      if (gem.visible && gem.position.distanceTo(p) < 0.9) {
        gem.visible = false;
        this.score++;
        document.getElementById('score').textContent = this.score;
      }
    }
  }
}
