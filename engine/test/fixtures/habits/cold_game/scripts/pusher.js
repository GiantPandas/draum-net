import { RigidBody3D } from 'draum';
import * as THREE from 'three';

const push = new THREE.Vector3();

/** After moveAndSlide: shove the rigid bodies a character ran into (characters do not push them by themselves). */
export function pushBodies(character, strength, dt) {
  for (let i = 0; i < character.getSlideCollisionCount(); i++) {
    const c = character.getSlideCollision(i);
    if (!(c.collider instanceof RigidBody3D)) continue;
    push.set(-c.normal.x, 0, -c.normal.z).multiplyScalar(strength * dt);
    c.collider.applyCentralImpulse(push);
  }
}
