import { Camera3D } from 'draum';
import * as THREE from 'three';

/** Looks down at the arena from above, drifting a little toward the player. */
export class TopCamera extends Camera3D {
  target = 'Player';
  offset = new THREE.Vector3(0, 19, 7);
  follow = 0.6;        // 0 stays on the centre, 1 follows the player exactly
  limit = [6, 5];      // how far (x, z) the view centre may leave the arena's centre
  smoothing = 4;

  ready() {
    this._shake = 0;
    this._target = this.tree.find(this.target);
    this._focus = new THREE.Vector3();
    this.place(1);
  }

  place(k) {
    const want = this._target ? this._target.globalPosition.multiplyScalar(this.follow) : new THREE.Vector3();
    want.y = 0;
    want.x = Math.max(-this.limit[0], Math.min(this.limit[0], want.x));
    want.z = Math.max(-this.limit[1], Math.min(this.limit[1], want.z));
    this._focus.lerp(want, k);
    this.position.copy(this._focus).add(this.offset);
    this.lookAt(this._focus);
    if (this._shake > 0) {
      const r = this.tree.random;
      this.position.x += r.randfRange(-1, 1) * this._shake;
      this.position.z += r.randfRange(-1, 1) * this._shake;
    }
  }

  shake(amount) {
    this._shake = Math.max(this._shake, amount);
  }

  process(dt) {
    this._shake = Math.max(0, this._shake - dt * 1.5);
    this.place(1 - Math.exp(-this.smoothing * dt));
  }
}
