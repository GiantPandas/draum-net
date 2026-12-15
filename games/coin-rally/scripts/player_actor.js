import { Node3D } from 'draum';

/**
 * One pre-placed player slot. Hidden until a member claims it. The authority writes the true
 * position every tick; clients smooth toward snapshot targets and never simulate. A slot is never
 * spawned or despawned at runtime — rooms are bounded by the scene (AGENTS.md invariant 5).
 */
export class PlayerActor extends Node3D {
  index = 0;
  claimedBy = null; // member id, or null while free
  name = '';
  authoritative = false; // authority tab: true for claimed slots
  target = null;         // client: [x, z] from the newest snapshot

  ready() {
    this.visible = false;
  }

  process(dt) {
    if (this.authoritative || !this.target) return;
    const k = Math.min(1, dt * 12); // exponential smoothing toward the authoritative position
    this.position.x += (this.target[0] - this.position.x) * k;
    this.position.z += (this.target[1] - this.position.z) * k;
  }

  /** Jump straight to a position (first reveal): no fly-in from the hidden spawn point. */
  snapTo(x, z) {
    this.position.x = x;
    this.position.z = z;
    this.target = null;
  }
}