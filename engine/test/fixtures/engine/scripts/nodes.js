import { Area3D, Asset, CharacterBody3D, MultiMesh3D, Node3D, Input } from 'draum';
import * as THREE from 'three';

export class Walker extends CharacterBody3D {
  speed = 4;
  physicsProcess(dt) {
    this.velocity.x = Input.getAxis('left', 'right') * this.speed;
    this.velocity.y = this.isOnFloor() ? 0 : this.velocity.y + this.tree.gravity * dt;
    this.moveAndSlide();
  }
}

export class Trigger extends Area3D {
  entered = 0;
  exited = 0;
  ready() {
    this.on('bodyEntered', (b) => { if (b.name === 'Walker') this.entered++; });
    this.on('bodyExited', (b) => { if (b.name === 'Walker') this.exited++; });
  }
}

export class Counter extends Node3D {
  ticks = 0;
  offset = new THREE.Vector3(1, 2, 3);
  process() { this.ticks++; }
}

export class Lid extends Asset {
  finished = null;
  ready() { this.on('animationFinished', (name) => (this.finished = name)); }
}

export class Crowd extends MultiMesh3D {
  ready() {
    for (let i = 0; i < this.count; i++) this.set(i, { position: [i, 0, -5] });
  }
}
