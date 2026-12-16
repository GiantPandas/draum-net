import { Node3D } from 'draum';

/** The round: counts the time survived and the horde on the HUD, and ends the run with 'survived' at the limit. */
export class Arena extends Node3D {
  survive = 60;

  ready() {
    this._horde = this.tree.find('Horde');
    this._shownTenths = -1;
    this._shownAlive = -1;
  }

  process() {
    const t = Math.min(this.tree.time, this.survive);
    const tenths = Math.floor(t * 10);
    if (tenths !== this._shownTenths) {
      this._shownTenths = tenths;
      this.tree.ui.set('#time', (tenths / 10).toFixed(1));
    }
    if (this._horde.alive !== this._shownAlive) {
      this._shownAlive = this._horde.alive;
      this.tree.ui.set('#alive', this._horde.alive);
    }
    if (this.tree.time >= this.survive && !this.tree.ended) {
      this.tree.ui.show('#survived', true);
      this.tree.quit('survived');
    }
  }
}
