import { node, Node3D, MeshInstance3D, ScreenEffect } from 'draum';

// Shaders named only here, in a script: a bullet scene at the top level, and a flash made when the gun fires.
export const Bullet = node(MeshInstance3D, { name: 'Bullet', mesh: { shape: 'sphere', radius: 0.1 }, shader: 'shaders/bullet.shader.js', params: { colour: '#ffffff' } });

export class Gun extends Node3D {
  fire() {
    this.addChild(Bullet.instantiate());
    this.addChild(node(ScreenEffect, { name: 'Flash', shader: 'shaders/bullet.shader.js' }).instantiate());
  }
}
