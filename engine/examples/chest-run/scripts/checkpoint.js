import { Area3D } from 'draum';

/** A flag on a pole. The player touching it makes it the level's checkpoint: a green flag runs up the pole. */
export class Checkpoint extends Area3D {
  active = false;

  ready() {
    this._flag = this.$('Flag');
    this._lit = this.$('FlagLit');
    this._glow = this.$('Glow');
    this._lowY = this._lit.position.y;
    this._highY = this._lowY + 1.5;
    this._activatedAt = -1;
    this.on('bodyEntered', (body) => {
      if (body.name !== 'Player' || this.active) return;
      this.activate();
    });
  }

  activate() {
    this.active = true;
    this._activatedAt = this.tree.time;
    this._flag.visible = false;
    this._lit.visible = true;
    this.tree.find('Level').reachCheckpoint(this);
  }

  process() {
    if (this._activatedAt < 0) return;
    const k = Math.min((this.tree.time - this._activatedAt) / 0.6, 1);
    const ease = 1 - (1 - k) ** 3;
    this._lit.position.y = this._lowY + (this._highY - this._lowY) * ease;
    this._glow.energy = 2 * ease;
  }
}
