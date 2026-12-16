import { RigidBody3D } from 'draum';

/** A chunk of a dead enemy: tumbles, shrinks, goes. */
export class Debris extends RigidBody3D {
  life = 1.1;
  color = '#e0484f';

  ready() {
    this._t = 0;
    this.mesh = this.$('Mesh');
    this.mesh.material = this.mesh.material.clone();
    this.mesh.material.color.set(this.color);
  }

  process(dt) {
    this._t += dt;
    const k = Math.max(0, 1 - this._t / this.life);
    this.mesh.scale.setScalar(k);
    if (this._t >= this.life) this.queueFree();
  }
}
