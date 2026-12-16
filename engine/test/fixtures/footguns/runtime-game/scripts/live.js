import { Area3D, CharacterBody3D, RigidBody3D } from 'draum';

/** Keeps the names of the bodies it reports entering and leaving. */
export class Watcher extends RigidBody3D {
  entered = [];
  exited = [];
  ready() {
    this.on('bodyEntered', (b) => this.entered.push(b.name));
    this.on('bodyExited', (b) => this.exited.push(b.name));
  }
}

export class Zone extends Area3D {
  entered = [];
  exited = [];
  ready() {
    this.on('bodyEntered', (b) => this.entered.push(b.name));
    this.on('bodyExited', (b) => this.exited.push(b.name));
  }
}

/** Walks along x at 1 m/s, with gravity. */
export class Strider extends CharacterBody3D {
  physicsProcess(dt) {
    this.velocity.y -= 9.8 * dt;
    this.velocity.x = 1;
    this.moveAndSlide();
  }
}
