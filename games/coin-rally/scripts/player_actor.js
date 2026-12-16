import { Node3D } from 'draum';
import { InterpBuffer } from '../vendor/features/interp/index.js';
import { INTERP_DELAY } from './level.js';

/**
 * One pre-placed player slot. Hidden until a member claims it. The authority writes the true
 * position every tick; clients render BETWEEN the last two received snapshots (interp plugin —
 * never chase a 20 Hz target with an exponential lerp, it pulses velocity on every arrival) and
 * never simulate. A slot is never spawned or despawned at runtime — rooms are bounded by the
 * scene (AGENTS.md invariant 5).
 */
export class PlayerActor extends Node3D {
  index = 0;
  claimedBy = null; // member id, or null while free
  name = '';
  authoritative = false; // authority tab: true for claimed slots
  target = null;         // client: [x, z] chase fallback while the buffer warms up (< 2 snapshots)
  ibuf = new InterpBuffer({ delay: INTERP_DELAY });

  ready() {
    this.visible = false;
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
    if (this.authoritative) return;
    const pose = this.ibuf.sample(performance.now() / 1000);
    if (pose) {
      // constant apparent motion between arrivals — the jitter class rounds3d proved and we lifted
      this.position.x = pose.x;
      this.position.z = pose.z;
      return;
    }
    if (!this.target) return;
    const k = Math.min(1, dt * 12); // warm-up fallback until the second snapshot lands
    this.position.x += (this.target[0] - this.position.x) * k;
    this.position.z += (this.target[1] - this.position.z) * k;
  }

  /** Jump straight to a position (first reveal): no fly-in from the hidden spawn point. */
  snapTo(x, z) {
    this.position.x = x;
    this.position.z = z;
    this.clearPose();
  }
}