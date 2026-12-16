import { Node3D } from 'draum';

/** A spawn warning on the floor: grows, then hands over to the enemy it announces. */
export class Portal extends Node3D {
  duration = 0.7;

  ready() {
    this._t = 0;
    this.ring = this.$('Ring');
  }

  process(dt) {
    this._t += dt;
    const k = Math.min(1, this._t / this.duration);
    this.ring.scale.setScalar(0.2 + 0.8 * k);
    this.ring.rotation.y += dt * 4;
    if (this._t >= this.duration) {
      this.emit('open', this.globalPosition);
      this.queueFree();
    }
  }
}
