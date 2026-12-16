import { Camera3D } from 'draum';
import * as THREE from 'three';

/** Follows a target node from an offset, smoothly. */
export class FollowCamera extends Camera3D {
  target = 'Player';
  offset = new THREE.Vector3(0, 6, 10);
  smoothing = 6;

  ready() {
    this._target = this.tree.find(this.target);
    if (!this._target) return;
    this.position.copy(this._target.globalPosition).add(this.offset);
    this.lookAt(this._target.globalPosition);
  }

  process(dt) {
    if (!this._target) return;
    const want = this._target.globalPosition.add(this.offset);
    this.position.lerp(want, 1 - Math.exp(-this.smoothing * dt));
    this.lookAt(this._target.globalPosition);
  }
}
