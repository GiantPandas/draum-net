import { Node3D } from 'draum';
import { RigAvatar, avatarTemplate } from './avatar.js';

/**
 * One pre-placed player slot. Hidden until a member claims it. The authority writes the true
 * position every tick; clients smooth toward snapshot targets and never simulate. A slot is never
 * spawned or despawned at runtime — rooms are bounded by the scene (AGENTS.md invariant 5).
 *
 * Visuals are the friendslop "common worker" rig (sphere head, little arms and legs, MIT);
 * gameplay geometry stays as it was: origin = feet, hitbox PLAYER_H tall, gun child at GUN_Y.
 */
export class PlayerActor extends Node3D {
  index = 0;
  color = '#4a7bd0'; // per-slot tint passed by the scene; skins can re-tint later
  claimedBy = null; // member id, or null while free
  authoritative = false; // authority tab: true for claimed slots
  target = null;         // client: [x, y, z] from the newest snapshot
  yawTarget = null;      // client: facing angle the mesh smooths toward
  mouthTarget = 0;       // 0..1 voice level the jaw lid follows (voice plugin drives this)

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
    if (!this.authoritative && this.target) {
      const k = Math.min(1, dt * 12); // exponential smoothing toward the authoritative position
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
    av.update(dt, this.position, this.position.y > 0.05, this.mouthTarget);
  }

  /** Jump straight to a position and facing (first reveal / round respawn): no fly-in. */
  snapTo(x, y, z, yaw = null) {
    this.position.set(x, y, z);
    if (yaw !== null) this.rotation.y = yaw;
    this.target = null;
    this.yawTarget = null;
    // teleport: drop the avatar's speed estimate so the walk cycle doesn't spew a sprint frame
    if (this.avatar?.built) {
      this.avatar._prev.set(x, y, z);
      this.avatar._speed = 0;
    }
  }
}