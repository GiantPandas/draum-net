import { Camera3D } from 'draum';
import * as THREE from 'three';

/** A high camera that follows a target from an offset, smoothly, looking a little ahead of it. */
export class FollowCamera extends Camera3D {
  target = 'Player';
  offset = new THREE.Vector3(0, 24, 15);
  smoothing = 5;

  ready() {
    this._target = this.tree.find(this.target);
    this._look = new THREE.Vector3();
    if (!this._target) return;
    this.position.copy(this._target.position).add(this.offset);
    this._look.copy(this._target.position);
    this.lookAt(this._look);
  }

  process(dt) {
    if (!this._target) return;
    const k = 1 - Math.exp(-this.smoothing * dt);
    const p = this._target.position;
    this.position.x += (p.x + this.offset.x - this.position.x) * k;
    this.position.y += (p.y + this.offset.y - this.position.y) * k;
    this.position.z += (p.z + this.offset.z - this.position.z) * k;
    this._look.x += (p.x - this._look.x) * k;
    this._look.y += (p.y - this._look.y) * k;
    this._look.z += (p.z - this._look.z) * k;
    this.lookAt(this._look);
  }
}
