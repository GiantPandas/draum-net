import { AnimatableBody3D, CharacterBody3D, RigidBody3D, Input } from 'draum';
import * as THREE from 'three';

/** A moving platform: eases from where it starts by `travel` and back once every `period` s, and turns `spin` rad/s about Y. */
export class Mover extends AnimatableBody3D {
  travel = new THREE.Vector3();
  period = 4;
  spin = 0;

  ready() {
    this.start = this.position.clone();
    this.yaw = this.rotation.y;
  }

  physicsProcess() {
    const t = this.tree.time;
    const k = 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / this.period);
    this.position.copy(this.start).addScaledVector(this.travel, k);
    this.rotation.y = this.yaw + this.spin * t;
  }
}

/** The starter's pattern: gravity only while not on the floor. Runs along X at `dir` × speed; `jump` leaps once. */
export class Rider extends CharacterBody3D {
  dir = 0;
  speed = 4;
  jump = 0;

  physicsProcess(dt) {
    this.velocity.x = this.dir * this.speed;
    this.velocity.y = this.isOnFloor() ? this.jump : this.velocity.y + this.tree.gravity * dt;
    this.jump = 0;
    this.moveAndSlide();
  }
}

/** A Rider steered by the left / right actions. */
export class Runner extends Rider {
  physicsProcess(dt) {
    this.dir = Input.getAxis('left', 'right');
    super.physicsProcess(dt);
  }
}

/** A door that slides to `target` while `moving`: script fields with names the engine must leave alone. */
export class Door extends AnimatableBody3D {
  target = new THREE.Vector3();
  moving = false;

  physicsProcess() {
    if (this.moving) this.position.lerp(this.target, 0.1);
  }
}

/** A Rider whose own fields share names with engine state; `steps` counts the ticks it saw them unchanged. */
export class Busy extends Rider {
  moving = true;
  platform = 'mine';
  onFloor = 'mine';
  collisions = 0;
  steps = 0;

  physicsProcess(dt) {
    super.physicsProcess(dt);
    if (this.moving === true && this.platform === 'mine' && this.onFloor === 'mine' && this.collisions === 0) this.steps++;
  }
}

/** A crate pushed along X by its own `force` field each tick. */
export class Thruster extends RigidBody3D {
  force = 8;

  physicsProcess() {
    this.applyCentralForce(new THREE.Vector3(this.force, 0, 0));
  }
}
