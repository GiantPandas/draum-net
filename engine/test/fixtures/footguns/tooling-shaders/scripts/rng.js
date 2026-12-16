import { node, Node3D, MeshInstance3D } from 'draum';

const ball = { shape: 'sphere', radius: 0.3 };
// Shaders a node first uses in the middle of the run: one that builds (and is drawn once off screen), one that cannot.
const good = node(MeshInstance3D, { name: 'Spawned', mesh: ball, shader: 'shaders/flat.shader.js', params: { speed: 3 } });
const bad = node(MeshInstance3D, { name: 'Spawned', mesh: ball, shader: 'shaders/noimport.shader.js', params: { speed: 3 } });

// The game's random numbers around shader uses, at start and when a node first uses a shader at tick 30.
export class Rng extends Node3D {
  spawn = 'good';
  first = 0;
  later = 0;

  ready() {
    this.first = Math.random();
  }

  physicsProcess() {
    if (this.tree.tick !== 30) return;
    this.addChild((this.spawn === 'good' ? good : bad).instantiate());
    this.later = Math.random();
  }
}
