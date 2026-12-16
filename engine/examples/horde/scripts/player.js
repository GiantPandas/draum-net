import { CharacterBody3D, Input } from 'draum';

/**
 * The knight: moves in 8 directions on the ground, turns to face where it moves, and fires a bolt at the nearest
 * enemy every fireInterval seconds. The horde calls damage() while enemies touch it.
 */
export class Player extends CharacterBody3D {
  speed = 6;
  turnRate = 14; // how fast the model turns toward its heading (1/s)
  maxHealth = 100;
  health = 100;
  fireInterval = 0.25;
  range = 26; // only enemies this close are targeted
  kills = 0;

  ready() {
    this._model = this.$('Model');
    this._horde = this.tree.find('Horde');
    this._bolts = this.tree.find('Bolts');
    this._heading = 0;
    this._walking = false;
    this._fireAt = 0.5; // first shot half a second in
    this._hurtSoundAt = 0;
    this._shownHp = -1;
    this._model.play('idle');
    this._showHealth();
  }

  physicsProcess(dt) {
    const dir = Input.getVector('left', 'right', 'forward', 'back');
    const len = Math.min(1, Math.hypot(dir.x, dir.y));
    const nx = len > 0 ? dir.x / Math.hypot(dir.x, dir.y) : 0;
    const nz = len > 0 ? dir.y / Math.hypot(dir.x, dir.y) : 0;
    this.velocity.x = nx * len * this.speed;
    this.velocity.z = nz * len * this.speed;
    this.velocity.y = this.isOnFloor() ? -1 : this.velocity.y + this.tree.gravity * dt;
    this.moveAndSlide();

    const walking = len > 0.1;
    if (walking) {
      this._heading = Math.atan2(nx, nz);
      // walk is an in-place 1 m/s cycle; play it a little slower than the true speed so the legs do not blur
      this._model.speed = 0.5 * this.speed * len;
    }
    if (walking !== this._walking) {
      this._walking = walking;
      this._model.play(walking ? 'walk' : 'idle', { fade: 0.15 });
      if (!walking) this._model.speed = 1;
    }
    // turn the model toward the heading along the short way round
    let d = this._heading - this._model.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this._model.rotation.y += d * Math.min(1, this.turnRate * dt);

    if (this.tree.time >= this._fireAt) this._fire();
  }

  _fire() {
    const p = this.position;
    const target = this._horde.nearest(p.x, p.z, this.range);
    if (target < 0) {
      this._fireAt = this.tree.time + 0.05; // nothing in range: look again soon
      return;
    }
    this._fireAt = this.tree.time + this.fireInterval;
    const P = this._horde.positions;
    // lead the target a little: aim where it will be when the bolt arrives
    const tx = P[target * 3], tz = P[target * 3 + 2];
    const dist = Math.hypot(tx - p.x, tz - p.z);
    const lead = dist / this._bolts.flySpeed;
    const ax = tx + this._horde.vel[target * 2] * lead - p.x;
    const az = tz + this._horde.vel[target * 2 + 1] * lead - p.z;
    const al = Math.hypot(ax, az) || 1;
    this._bolts.fire(p.x + (ax / al) * 0.6, 1.15, p.z + (az / al) * 0.6, ax / al, az / al);
    this.tree.playSound('fire', { at: p, volume: 0.6 });
  }

  damage(amount) {
    if (this.health <= 0) return;
    this.health = Math.max(0, this.health - amount);
    if (this.tree.time >= this._hurtSoundAt) {
      this._hurtSoundAt = this.tree.time + 0.35;
      this.tree.playSound('hurt', { at: this.position });
    }
    this._showHealth();
    if (this.health <= 0) {
      this._model.stop();
      this.tree.ui.show('#died', true);
      this.tree.quit('died');
    }
  }

  addKill() {
    this.kills++;
    this.tree.ui.set('#kills', this.kills);
  }

  _showHealth() {
    const hp = Math.ceil(this.health);
    if (hp === this._shownHp) return;
    this._shownHp = hp;
    this.tree.ui.set('#hp', hp);
    this.tree.ui.style('#hp-fill', 'width', `${(100 * this.health) / this.maxHealth}%`);
  }
}
