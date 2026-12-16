import { Node3D, AnimatableBody3D, CharacterBody3D, RigidBody3D, print } from 'draum';
// Habit: move bodies by writing this.position, sometimes in process() instead of physicsProcess()
export class LiftPhys extends AnimatableBody3D {      // the documented way
  physicsProcess(dt) { this.position.x = -3 + Math.min(this.tree.time, 2) * 3; }
}
export class LiftProc extends AnimatableBody3D {      // the habit: animate in process (render-loop style)
  process(dt) { this.position.x = 3 + Math.min(this.tree.time, 2) * 3; }
}
export class Rider extends CharacterBody3D {
  physicsProcess(dt) {
    if (!this.isOnFloor()) this.velocity.y += this.tree.gravity * dt; else this.velocity.y = 0;
    this.moveAndSlide();
  }
}
export class Pusher extends RigidBody3D {              // a rigid body teleported every frame from process
  process(dt) { this.position.x = -6 + this.tree.time * 2; this.position.y = 1; }
}
export class Walker extends CharacterBody3D {          // a character moved by position, no moveAndSlide
  process(dt) { this.position.x += 3 * dt; }
}
