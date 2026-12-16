import { Node3D } from 'draum';
import { NoodleAvatar } from './noodle_avatar.js';
import { InterpBuffer } from '../vendor/features/interp/index.js';
import { INTERP_DELAY } from './level.js';

/**
 * One pre-placed player slot. Hidden until a member claims it. The authority writes the true
 * position every tick; clients render BETWEEN the last two received snapshots (interp plugin —
 * never chase a 20 Hz target with an exponential lerp, it pulses velocity on every arrival) and
 * never simulate. A slot is never spawned or despawned at runtime — rooms are bounded by the scene
 * (AGENTS.md invariant 5).
 *
 * Visuals are the noodle: the skap asset assets/noodle.asset.js (sphere head, little face, noodle
 * limbs), built per slot; the GLB rig in avatar.js stays as the archive path. Gameplay geometry
 * stays as it was: origin = feet, hitbox PLAYER_H tall, gun child at GUN_Y.
 */
export class PlayerActor extends Node3D {
  index = 0;
  color = '#4a7bd0'; // per-slot tint passed by the scene; skins can re-tint later
  claimedBy = null; // member id, or null while free
  authoritative = false; // authority tab: true for claimed slots
  ibuf = new InterpBuffer({ delay: INTERP_DELAY }); // client: last received snapshots — interpolated over
  target = null;       // client warm-up fallback chase while the buffer has < 2 entries
  yawTarget = null;    // client: facing angle the mesh smooths toward during warm-up
  mouthTarget = 0;     // 0..1 voice level the mouth follows (voice plugin drives this)

  avatar = null;
  _buildFailed = false;

  ready() {
    this.visible = false;
    this.avatar = new NoodleAvatar(this.color);
    this.add(this.avatar.root);
    // Each slot builds its own noodle from the cached skap module (own skeleton, own tints);
    // slots stay hidden until it's in.
    this.avatar.build().catch((err) => {
      this._buildFailed = true;
      this._buildError = String(err?.message ?? err); // diag surfaces it; never fail silently
    });
  }

  /** Record one received snapshot row — arrival time is the sample clock (interp plugin). */
  feedPose(x, y, z, yaw) {
    this.ibuf.feed(performance.now() / 1000, { x, y, z, yaw });
  }

  /** Teleport, first reveal or departure: every interpolated pair is dead. */
  clearPose() {
    this.ibuf.clear();
    this.target = null;
    this.yawTarget = null;
  }

  process(dt) {
    const av = this.avatar;
    if (!this.authoritative) {
      // Render received snapshots INTERP_DELAY behind the newest pair: constant apparent motion
      // between 20 Hz arrivals instead of a chase that pulses on each one. Only known states are
      // drawn (invariant 2); stalls hold the nearest entry, never extrapolate.
      const pose = this.ibuf.sample(performance.now() / 1000);
      if (pose) {
        this.position.set(pose.x, pose.y, pose.z);
        this.rotation.y = pose.yaw ?? this.rotation.y; // the plugin lerps yaw on the shortest arc
      } else if (this.target) {
        const k = Math.min(1, dt * 12); // warm-up fallback until the second snapshot lands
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
    this.clearPose(); // a teleport invalidates every interpolated pair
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