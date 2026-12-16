import { Node3D } from 'draum';
import { InterpBuffer } from '../vendor/features/interp/index.js';
import { RigAvatar, avatarTemplate } from '../vendor/features/rig/index.js';
import { INTERP_DELAY } from './level.js';

// Per-slot tints so the roster reads at a glance (rounds3d's palette shape; the rig derives
// nose/mouth from the jacket color, the capsule fallback stays the scene's blue).
const SLOT_COLORS = ['#4a7bd0', '#d0564a', '#4ab868', '#d0a54a', '#9a5ad0', '#4ac3d0', '#d04a9a', '#8a8f98'];

/**
 * One pre-placed player slot. Hidden until a member claims it. The authority writes the true
 * position every tick; clients render BETWEEN the last two received snapshots (interp plugin —
 * never chase a 20 Hz target with an exponential lerp, it pulses velocity on every arrival) and
 * never simulate. A slot is never spawned or despawned at runtime — rooms are bounded by the
 * scene (AGENTS.md invariant 5).
 *
 * Visuals: the friendslop common-worker rig (rig plugin) builds async per tab; the scene's capsule
 * stays as fallback until `built`, then hides. Build failures are counted, never silent.
 */
export class PlayerActor extends Node3D {
  index = 0;
  claimedBy = null; // member id, or null while free
  name = '';
  authoritative = false; // authority tab: true for claimed slots
  target = null;         // client: [x, z] chase fallback while the buffer warms up (< 2 snapshots)
  ibuf = new InterpBuffer({ delay: INTERP_DELAY });

  avatar = null;
  _buildFailed = false;
  _buildError = null;
  onBuilt = null;       // game diag hooks (RallyGame counts them; e2e asserts the rig landed)
  onBuildFailed = null;

  ready() {
    this.visible = false;
    this.avatar = new RigAvatar(SLOT_COLORS[this.index % SLOT_COLORS.length]);
    this.add(this.avatar.root);
    // feet sit 0.8u under the actor origin (capsule center → ground); the rig's origin is its feet
    this.avatar.root.position.y = -0.8;
    avatarTemplate()
      .then(() => this.avatar.build())
      .then(() => {
        for (const c of this.children) {
          if (c === this.avatar.root) continue;
          c.visible = false; // the fallback capsule leaves the picture once the rig is in
          if (c.object) c.object.visible = false;
        }
        this.onBuilt?.(this);
      })
      .catch((err) => {
        this._buildFailed = true;
        this._buildError = String(err?.message ?? err); // diag surfaces it; the capsule keeps rendering
        this.onBuildFailed?.(this);
      });
  }

  /** Record one received snapshot row — arrival time is the sample clock, newest wins. */
  feedPose(x, z) {
    this.ibuf.feed(performance.now() / 1000, { x, z });
  }

  /** Teleport, first reveal or departure: every interpolated pair is dead. */
  clearPose() {
    this.ibuf.clear();
    this.target = null;
  }

  process(dt) {
    if (!this.authoritative && this.target) {
      const pose = this.ibuf.sample(performance.now() / 1000);
      if (pose) {
        // constant apparent motion between arrivals — the jitter class rounds3d proved and we lifted
        this.position.x = pose.x;
        this.position.z = pose.z;
      } else {
        const k = Math.min(1, dt * 12); // warm-up fallback until the second snapshot lands
        this.position.x += (this.target[0] - this.position.x) * k;
        this.position.z += (this.target[1] - this.position.z) * k;
      }
    }
    if (this.avatar?.built) {
      // feet-relative world position: the airborne hysteresis reads y≈0 as grounded
      this.avatar.update(dt, { x: this.position.x, y: this.position.y - 0.8, z: this.position.z });
    }
  }

  /** Jump straight to a position (first reveal): no fly-in from the hidden spawn point. */
  snapTo(x, z) {
    this.position.x = x;
    this.position.z = z;
    this.clearPose();
    this.avatar?.teleportTo(x, this.position.y - 0.8, z); // no sprint-frame spew after a jump
  }
}