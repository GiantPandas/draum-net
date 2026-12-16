import { Node3D } from 'draum';
import { RigAvatar, avatarTemplate } from './avatar.js';
import { INTERP_DELAY } from './level.js';

/**
 * One pre-placed player slot. Hidden until a member claims it. The authority writes the true
 * position every tick; clients render received snapshots interpolated (ibuf) and never simulate.
 * A slot is never spawned or despawned at runtime — rooms are bounded by the scene (AGENTS.md
 * invariant 5).
 *
 * Visuals are the friendslop "common worker" rig (sphere head, little arms and legs, MIT);
 * gameplay geometry stays as it was: origin = feet, hitbox PLAYER_H tall, gun child at GUN_Y.
 */
export class PlayerActor extends Node3D {
  index = 0;
  color = '#4a7bd0'; // per-slot tint passed by the scene; skins can re-tint later
  claimedBy = null; // member id, or null while free
  authoritative = false; // authority tab: true for claimed slots
  ibuf = null;         // client: last received snapshots [{t,x,y,z,yaw}], newest last — interpolated over
  target = null;       // client fallback chase target when the buffer has < 2 entries
  yawTarget = null;    // client: facing angle the mesh smooths toward
  mouthTarget = 0;     // 0..1 voice level the jaw lid follows (voice plugin drives this)

  avatar = null;
  _buildFailed = false;

  ready() {
    this.visible = false;
    this.avatar = new RigAvatar(this.color);
    this.add(this.avatar.root);
    // The rig loads once per tab from the shared template; slots stay hidden until it's in.
    avatarTemplate()
      .then(() => this.avatar.build())
      .catch((err) => {
        this._buildFailed = true;
        this._buildError = String(err?.message ?? err); // diag surfaces it; never fail silently
      });
  }

  process(dt) {
    const av = this.avatar;
    if (!this.authoritative && this.ibuf && this.ibuf.length >= 2) {
      // Render received snapshots INTERP_DELAY behind the newest pair: constant apparent motion
      // between 20 Hz arrivals instead of an exponential chase that pulses on each one. Only
      // known states are drawn (invariant 2) — a late snapshot corrects, never the other way.
      const buf = this.ibuf;
      const t = performance.now() / 1000 - INTERP_DELAY;
      let a = buf[0];
      let b = buf[buf.length - 1];
      // bracket the render time between two consecutive entries; when it falls outside the buffer
      // (a stalled stream) the k-clamp below holds the nearest end instead of extrapolating
      for (let i = 0; i < buf.length - 1; i++) {
        if (t >= buf[i].t && t <= buf[i + 1].t) { a = buf[i]; b = buf[i + 1]; break; }
      }
      const k = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 1;
      this.position.set(
        a.x + (b.x - a.x) * k,
        a.y + (b.y - a.y) * k,
        a.z + (b.z - a.z) * k,
      );
      let dy = b.yaw - a.yaw; // shortest arc: facing never spins the long way between snapshots
      dy = (((dy + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      this.rotation.y = a.yaw + dy * k;
    } else if (!this.authoritative && this.target) {
      const k = Math.min(1, dt * 12); // fallback: exponential chase while the buffer warms up
      this.position.x += (this.target[0] - this.position.x) * k;
      this.position.y += (this.target[1] - this.position.y) * k;
      this.position.z += (this.target[2] - this.position.z) * k;
      if (this.yawTarget !== null) {
        // shortest-arc yaw smoothing so facing never spins the long way around
        let d = this.yawTarget - this.rotation.y;
        d = (((d + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
        this.rotation.y += d * k;
      }
    }
    if (!av || !av.built) return; // invisible until the template lands
    av.update(dt, this.position, this.mouthTarget);
  }

  /** Cosmetic recoil twitch on the gun arm (shots call it per tab). */
  recoil() {
    if (this.avatar?.built) this.avatar.recoil();
  }

  /** Cosmetic feedback: white hit-flash pulse; delegates once the rig exists. */
  flash() {
    if (this.avatar?.built) this.avatar.hitFlash();
  }

  /** Poison rim on/off (from the snapshot's additive `po` bit — cosmetic only). */
  setPoisoned(on) {
    if (this.avatar?.built) this.avatar.setPoisoned(on);
  }

  /** Jump straight to a position and facing (first reveal / round respawn): no fly-in. */
  snapTo(x, y, z, yaw = null) {
    this.position.set(x, y, z);
    if (yaw !== null) this.rotation.y = yaw;
    this.target = null;
    this.yawTarget = null;
    this.ibuf = null; // a teleport invalidates every interpolated pair
    // teleport: drop the avatar's speed estimate so the walk cycle doesn't spew a sprint frame
    if (this.avatar?.built) {
      this.avatar._prev.set(x, y, z);
      this.avatar._speed = 0;
      this.avatar._air = false;
      this.avatar._airT = 0;
      this.avatar._walking = false;
      this.avatar._rate = 1;
      this.avatar.facing.rotation.x = 0; // lean eases back in from level
    }
  }
}