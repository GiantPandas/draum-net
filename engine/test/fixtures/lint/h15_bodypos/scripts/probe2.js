import { RigidBody3D, CharacterBody3D, Area3D, print } from 'draum';
// Habit: teleport bodies by writing position (three.js style), no velocity / moveAndSlide
export class PusherProc extends RigidBody3D {          // rigid body dragged along x in process
  process(dt) { this.position.x = -6 + this.tree.time * 2; this.position.y = 0.5; this.position.z = -4; }
}
export class PusherPhys extends RigidBody3D {          // same, in physicsProcess
  physicsProcess(dt) { this.position.x = -6 + this.tree.time * 2; this.position.y = 0.5; this.position.z = 4; }
}
export class Walker extends CharacterBody3D {          // character moved by position += in process (no moveAndSlide)
  process(dt) { this.position.x += 3 * dt; }
}
export class Sensor extends Area3D {
  hits = 0;
  ready() { this.on('bodyEntered', (b) => { if (b.name !== 'Ground') { this.hits++; print(this.name, 'entered by', b.name, 'at', this.tree.time.toFixed(2)); } }); }
}
