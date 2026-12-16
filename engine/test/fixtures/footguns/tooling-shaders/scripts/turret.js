import { node, Node3D, MeshInstance3D } from 'draum';

// A shell class the file keeps to itself, with a misspelt param.
class Shell extends MeshInstance3D {}

export class Turret extends Node3D {
  fire() {
    this.addChild(node(Shell, { name: 'Shell', mesh: { shape: 'sphere', radius: 0.1 }, shader: 'shaders/bullet.shader.js', params: { colr: '#ff0000' } }).instantiate());
  }
}
