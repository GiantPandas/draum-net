import { CharacterBody3D } from 'draum';
import * as THREE from 'three';
import { pushBodies } from './pusher.js';

/** Walks straight at the player and hurts it on contact. */
export class Enemy extends CharacterBody3D {
  speed = 3;
  hp = 3;
  damage = 12;
  reach = 1.15;
  attackInterval = 0.8;
  color = '#e0484f';
  shove = 25;
  points = 1;          // how hard it pushes crates it walks into

  ready() {
    this.body = this.$('Body');
    this.body.material = this.body.material.clone();
    this.body.material.color.set(this.color);
    this._baseColor = this.body.material.color.clone();
    this._flash = 0;
    this._attack = 0;
    this._knock = new THREE.Vector3();
    this._spawnT = 0;
    this.body.scale.setScalar(0.01);
  }

  physicsProcess(dt) {
    const player = this.tree.find('Player');
    this._attack -= dt;
    this._spawnT = Math.min(1, this._spawnT + dt * 3);
    this.body.scale.setScalar(this._spawnT);

    const to = new THREE.Vector3();
    if (player && !player.dead) {
      to.subVectors(player.globalPosition, this.globalPosition);
      to.y = 0;
      const d = to.length();
      if (d < this.reach && this._attack <= 0) {
        this._attack = this.attackInterval;
        player.hurt(this.damage);
      }
      if (d > 0.001) to.multiplyScalar(1 / d);
    }
    this.velocity.x = to.x * this.speed + this._knock.x;
    this.velocity.z = to.z * this.speed + this._knock.z;
    this.velocity.y = this.isOnFloor() ? 0 : this.velocity.y + this.tree.gravity * dt;
    this._knock.multiplyScalar(Math.exp(-8 * dt));
    this.moveAndSlide();
    pushBodies(this, this.shove, dt);
    if (to.lengthSq() > 0) {
      const p = this.globalPosition;
      this.body.lookAt(p.x + to.x, p.y, p.z + to.z);
    }
  }

  process(dt) {
    if (this._flash > 0) {
      this._flash -= dt;
      this.body.material.color.copy(this._flash > 0 ? new THREE.Color('#ffffff') : this._baseColor);
    }
  }

  takeHit(damage, dir) {
    this.hp -= damage;
    this._flash = 0.08;
    this._knock.addScaledVector(dir, 6);
    this.tree.playSound('hit', { at: this.globalPosition, volume: 0.5 });
    if (this.hp <= 0) this.die();
  }

  die() {
    if (!this.inGroup('enemy')) return;
    this.removeFromGroup('enemy');
    this.tree.playSound('enemyDie', { at: this.globalPosition });
    this.emit('died', this);
    this.queueFree();
  }
}
