import { AnimatableBody3D } from 'draum';

/**
 * Slides back and forth from where it starts by (travelX, travelY), easing at the ends, once every period seconds.
 * A CharacterBody3D standing on it rides along by itself.
 */
export class MovingPlatform extends AnimatableBody3D {
  travelX = 4;
  travelY = 0;
  period = 4;

  ready() {
    this._start = this.position.clone();
  }

  physicsProcess() {
    const k = 0.5 - 0.5 * Math.cos((2 * Math.PI * this.tree.time) / this.period);
    this.position.set(this._start.x + this.travelX * k, this._start.y + this.travelY * k, this._start.z);
  }
}
