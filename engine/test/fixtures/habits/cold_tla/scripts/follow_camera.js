import { Camera3D } from 'draum';
import * as THREE from 'three';

/** A side-on camera: stays `distance` in front of the track (+Z), a little above, leading the player the way it runs. */
export class FollowCamera extends Camera3D {
  target = 'Player';
  distance = 10.5;
  height = 2.2;
  lookHeight = 1.6;
  lead = 2.5; // metres ahead of the player, in the direction it faces
  smoothing = 5;
  minX = -2; // keep the start and end of the level in frame without showing past them
  maxX = 63;

  ready() {
    this._target = this.tree.find(this.target);
    this._focus = new THREE.Vector3();
    this._aim(this._focus);
    this._place(1);
  }

  process(dt) {
    const want = new THREE.Vector3();
    this._aim(want);
    this._focus.lerp(want, 1 - Math.exp(-this.smoothing * dt));
    this._place();
  }

  _aim(out) {
    const p = this._target.globalPosition;
    const x = THREE.MathUtils.clamp(p.x + this.lead * (this._target.facing ?? 1), this.minX, this.maxX);
    // Follow height loosely, and do not dive after a fall.
    out.set(x, Math.max(p.y, -1) * 0.6, 0);
  }

  _place() {
    this.position.set(this._focus.x, this._focus.y + this.height, this.distance);
    this.lookAt(new THREE.Vector3(this._focus.x, this._focus.y + this.lookHeight, 0));
  }
}
