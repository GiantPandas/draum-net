import { CharacterBody3D, Input } from 'draum';

/**
 * The knight. Runs along X with left/right, jumps with jump (a short tap is a short hop), plays walk/idle on its
 * 'Model' child and turns it to face the way it runs. Falling below fallY puts it back at the level's checkpoint.
 */
export class Player extends CharacterBody3D {
  speed = 6.5;
  groundAccel = 60;
  airAccel = 30;
  jumpSpeed = 11;
  coyoteTime = 0.1; // a jump still works this long after running off an edge
  jumpBuffer = 0.12; // a jump pressed this long before landing still happens
  fallY = -6;
  // stepHeight (a CharacterBody3D field) is set in the scene: it lets him climb over ledge corners he lands on.
  facing = 1; // +1 right, -1 left
  respawns = 0;

  ready() {
    this.model = this.$('Model');
    this.level = this.tree.find('Level');
    this._sinceFloor = 0;
    this._sinceJumpPress = Infinity;
    this._jumping = false;
    this._clip = '';
    this._play('idle');
  }

  physicsProcess(dt) {
    const frozen = this.level.won;
    const dir = frozen ? 0 : Input.getAxis('left', 'right'); // -1 to 1: a stick halfway runs at half speed
    if (dir !== 0) this.facing = Math.sign(dir);

    // Run: ease toward the target speed, quicker on the ground than in the air.
    const target = dir * this.speed;
    const accel = (this.isOnFloor() ? this.groundAccel : this.airAccel) * dt;
    this.velocity.x += Math.max(-accel, Math.min(accel, target - this.velocity.x));
    this.velocity.z = 0;

    // Jump, with coyote time and a buffer so it feels fair at the edges.
    this._sinceFloor = this.isOnFloor() ? 0 : this._sinceFloor + dt;
    this._sinceJumpPress = !frozen && Input.isActionJustPressed('jump') ? 0 : this._sinceJumpPress + dt;
    if (this._sinceJumpPress <= this.jumpBuffer && this._sinceFloor <= this.coyoteTime && !this._jumping) {
      this.velocity.y = this.jumpSpeed;
      this._jumping = true;
      this._sinceJumpPress = Infinity;
      this._sinceFloor = Infinity;
      this.tree.playSound('jump', { at: this.globalPosition });
    } else if (this.isOnFloor() && this.velocity.y <= 0) {
      this._jumping = false;
      this.velocity.y = 0;
    } else {
      // Let go of jump on the way up for a shorter hop (a cap, so a quick tap still clears a small step).
      if (this._jumping && !Input.isActionPressed('jump')) this.velocity.y = Math.min(this.velocity.y, this.jumpSpeed * 0.45);
      this.velocity.y += this.tree.gravity * dt;
    }

    // Standing on the lift (an AnimatableBody3D), the physics carries him along with it.
    this.moveAndSlide();
    this.position.z = 0; // a side-scroller: stay on the track

    if (this.position.y < this.fallY) this.respawn();
  }

  process(dt) {
    // Face the way we run (the knight faces +Z at rest: +90° about Y faces +X).
    const want = (this.facing * Math.PI) / 2;
    this.model.rotation.y += (want - this.model.rotation.y) * (1 - Math.exp(-14 * dt));

    const run = Math.abs(this.velocity.x);
    if (!this.isOnFloor()) {
      this.model.speed = 0.35; // legs slow down mid-air
    } else if (run > 0.4) {
      this._play('walk');
      // The clip is a 1 m/s walk; play it faster with speed, capped so it does not turn into a blur.
      this.model.speed = Math.min(2.6, 0.6 + run * 0.35);
    } else {
      this._play('idle');
      this.model.speed = 1;
    }
  }

  respawn() {
    this.respawns++;
    this.position.copy(this.level.respawnPoint);
    this.velocity.set(0, 0, 0);
    this._jumping = false;
    this.facing = 1;
    this.tree.playSound('fall');
  }

  _play(clip) {
    if (this._clip === clip) return;
    this._clip = clip;
    this.model.play(clip, { fade: 0.15 });
  }
}
