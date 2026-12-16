import { CharacterBody3D, Input } from 'draum';
import * as THREE from 'three';
import bulletScene from '../scenes/bullet.scene.js';
import { pushBodies } from './pusher.js';

/** Twin-stick: moves with left/right/up/down, aims and fires with the aim_* actions. */
export class Player extends CharacterBody3D {
  speed = 7;
  maxHp = 100;
  hp = 100;
  fireInterval = 0.14;
  bulletSpeed = 30;
  invulnTime = 0.5;
  dead = false;

  ready() {
    this.body = this.$('Body');
    this._cooldown = 0;
    this._invuln = 0;
    this._aim = new THREE.Vector3(0, 0, -1);
    this.hp = this.maxHp;
    this.flash = this.$('MuzzleFlash');
    this.torso = this.$('Body/Torso');
    this.torso.material = this.torso.material.clone();
    this._torsoColor = this.torso.material.color.clone();
    this._hurtT = 0;
  }

  process(dt) {
    this.flash.energy = Math.max(0, this.flash.energy - dt * 120);
    this._hurtT = Math.max(0, this._hurtT - dt);
    this.torso.material.color.copy(this._torsoColor).lerp(new THREE.Color('#ff3030'), this._hurtT / 0.3);
  }

  physicsProcess(dt) {
    if (this.dead) return;
    const move = Input.getVector('left', 'right', 'up', 'down');
    this.velocity.x = move.x * this.speed;
    this.velocity.z = move.y * this.speed;
    this.velocity.y = this.isOnFloor() ? 0 : this.velocity.y + this.tree.gravity * dt;
    this.moveAndSlide();
    pushBodies(this, 40, dt);

    this._cooldown -= dt;
    this._invuln -= dt;
    const aim = Input.getVector('aim_left', 'aim_right', 'aim_up', 'aim_down');
    if (aim.length() > 0.3) {
      this._aim.set(aim.x, 0, aim.y).normalize();
      if (this._cooldown <= 0) this.fire();
    } else if (move.length() > 0.3) {
      this._aim.set(move.x, 0, move.y).normalize();
    }
    // face the aim direction (lookAt turns +Z toward the point)
    const p = this.globalPosition;
    this.body.lookAt(p.x + this._aim.x, p.y, p.z + this._aim.z);
  }

  fire() {
    this._cooldown = this.fireInterval;
    const p = this.globalPosition;
    const spread = this.tree.random.randfRange(-0.04, 0.04);
    const dir = this._aim.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), spread);
    const b = bulletScene.instantiate({ position: [p.x + dir.x * 0.8, p.y + 0.1, p.z + dir.z * 0.8] });
    b.velocity = dir.multiplyScalar(this.bulletSpeed);
    this.getParent().addChild(b);
    this.flash.energy = 8;
    this.tree.playSound('shoot', { at: p, volume: 0.6 });
  }

  hurt(amount) {
    if (this.dead || this._invuln > 0) return;
    this._invuln = this.invulnTime;
    this.hp = Math.max(0, this.hp - amount);
    this._hurtT = 0.3;
    this.tree.playSound('hurt', { at: this.globalPosition });
    this.emit('hpChanged', this.hp, this.maxHp);
    if (this.hp <= 0) {
      this.dead = true;
      this.velocity.set(0, 0, 0);
      this.emit('died');
    }
  }
}
