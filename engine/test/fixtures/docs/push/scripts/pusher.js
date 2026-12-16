import { CharacterBody3D, RigidBody3D, Input } from 'draum';

export class Pusher extends CharacterBody3D {
  speed = 4;
  pushForce = 40;

  physicsProcess(dt) {
    this.velocity.x = Input.getAxis('left', 'right') * this.speed;
    this.velocity.z = 0;
    if (this.isOnFloor()) this.velocity.y = 0;
    else this.velocity.y += this.tree.gravity * dt;
    this.moveAndSlide();
    // moveAndSlide does not push rigid bodies: push the ones it ran into
    for (let i = 0; i < this.getSlideCollisionCount(); i++) {
      const c = this.getSlideCollision(i);
      if (c.collider instanceof RigidBody3D) c.collider.applyCentralImpulse(c.normal.clone().multiplyScalar(-this.pushForce * dt));
    }
  }
}
