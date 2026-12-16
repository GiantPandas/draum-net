import { Area3D } from 'draum';

/** Spins and bobs; touching it with the player collects it (sound, HUD count), then it pops up and vanishes. */
export class Coin extends Area3D {
  spinSpeed = 3; // radians per second

  ready() {
    this.model = this.$('Model');
    this._baseY = this.position.y;
    this._phase = this.position.x * 0.7; // neighbours out of step, but the same on every run
    this._collectedAt = -1;
    this.on('bodyEntered', (body) => {
      if (body.name !== 'Player' || this._collectedAt >= 0) return;
      this._collectedAt = this.tree.time;
      this.removeFromGroup('coin');
      this.tree.find('Level').collectCoin(this.globalPosition);
      this.tree.after(0.3, () => this.queueFree());
    });
  }

  process(dt) {
    const t = this.tree.time;
    if (this._collectedAt < 0) {
      this.model.rotation.y = t * this.spinSpeed + this._phase;
      this.position.y = this._baseY + 0.12 * Math.sin(t * 2.4 + this._phase);
    } else {
      // Collected: spin fast, rise and shrink away.
      const k = Math.min((t - this._collectedAt) / 0.3, 1);
      this.model.rotation.y += dt * 18;
      this.position.y += dt * 4;
      this.scale.setScalar(1 - k * 0.9);
    }
  }
}
