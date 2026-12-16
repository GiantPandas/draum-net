import { Node3D } from 'draum';

/** The level's state: coins, the clock, the current checkpoint and the win. Other nodes find it as 'Level'. */
export class Level extends Node3D {
  coins = 0;
  totalCoins = 0;
  elapsed = 0;
  won = false;
  checkpoint = 'Start'; // the name of the current checkpoint

  ready() {
    this.totalCoins = this.tree.getNodesInGroup('coin').length;
    this._respawn = this.tree.find('Player').position.clone();
    this._shownTenths = -1;
    this._hideToast = null;
    this.tree.ui.set('#coins', 0);
    this.tree.ui.set('#total', this.totalCoins);
    this.tree.ui.set('#time', '0.0');
  }

  process(dt) {
    if (this.won) return;
    this.elapsed += dt;
    const tenths = Math.floor(this.elapsed * 10);
    if (tenths !== this._shownTenths) {
      this._shownTenths = tenths;
      this.tree.ui.set('#time', this._clock());
    }
  }

  /** The elapsed time as the HUD shows it: whole tenths of a second. */
  _clock() {
    return (Math.floor(this.elapsed * 10) / 10).toFixed(1);
  }

  /** Where the player comes back after a fall. */
  get respawnPoint() {
    return this._respawn;
  }

  collectCoin(at) {
    this.coins++;
    this.tree.ui.set('#coins', this.coins);
    this.tree.playSound('coin', { at });
  }

  reachCheckpoint(cp) {
    this.checkpoint = cp.name;
    this._respawn = cp.globalPosition.clone();
    this._respawn.y += 1.2;
    this._respawn.z = 0;
    this.tree.playSound('checkpoint', { at: cp.globalPosition });
    this.toast('Checkpoint!');
  }

  toast(text, seconds = 1.6) {
    this.tree.ui.set('#toast', text);
    this.tree.ui.show('#toast', true);
    if (this._hideToast) this._hideToast();
    this._hideToast = this.tree.after(seconds, () => this.tree.ui.show('#toast', false));
  }

  win() {
    if (this.won) return;
    this.won = true;
    this.tree.ui.show('#toast', false);
    this.tree.ui.show('#help', false);
    this.tree.ui.set('#win-stats', `${this.coins} / ${this.totalCoins} coins in ${this._clock()} s`);
    this.tree.ui.show('#win', true);
    this.tree.playSound('win');
    // Let the lid swing open on screen before the run ends.
    this.tree.after(1.5, () => this.tree.quit('won'));
  }
}
