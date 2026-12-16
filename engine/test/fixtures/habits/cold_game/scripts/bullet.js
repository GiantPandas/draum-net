import { Node3D, RigidBody3D } from 'draum';
import * as THREE from 'three';
import { Enemy } from './enemy.js';

/** A fast shot that sweeps a ray each tick: hits enemies, knocks crates, stops at walls. */
export class Bullet extends Node3D {
  velocity = new THREE.Vector3(0, 0, -30);
  life = 1.2;
  damage = 1;
  push = 2.5;
  mask = 1 | 4 | 8;   // world, enemies, crates

  ready() {
    const p = this.globalPosition;
    this.lookAt(p.x + this.velocity.x, p.y, p.z + this.velocity.z);
  }

  physicsProcess(dt) {
    this.life -= dt;
    if (this.life <= 0) return this.queueFree();
    const from = this.globalPosition;
    const to = from.clone().addScaledVector(this.velocity, dt);
    const hit = this.tree.physics.raycast(from, to, { mask: this.mask });
    if (!hit) {
      this.position.copy(to);
      return;
    }
    const dir = this.velocity.clone().normalize();
    if (hit.node instanceof Enemy) {
      hit.node.takeHit(this.damage, dir);
    } else if (hit.node instanceof RigidBody3D) {
      const offset = hit.point.clone().sub(hit.node.globalPosition);
      hit.node.applyImpulse(dir.multiplyScalar(this.push), offset);
      this.tree.playSound('crate', { at: hit.point, volume: 0.5 });
    }
    this.queueFree();
  }
}
