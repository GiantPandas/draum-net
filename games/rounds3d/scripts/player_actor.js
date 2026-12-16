import { Node3D } from 'draum';

/**
 * One pre-placed player slot. Hidden until a member claims it. The authority writes the true
 * position every tick; clients smooth toward snapshot targets and never simulate. A slot is never
 * spawned or despawned at runtime — rooms are bounded by the scene (AGENTS.md invariant 5).
 */
export class PlayerActor extends Node3D {
  index = 0;
  claimedBy = null; // member id, or null while free
  authoritative = false; // authority tab: true for claimed slots
  target = null;         // client: [x, y, z] from the newest snapshot
  yawTarget = null;      // client: facing angle the mesh smooths toward

  ready() {
    this.visible = false;
  }

  process(dt) {
    if (this.authoritative || !this.target) return;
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

  /** Jump straight to a position and facing (first reveal / round respawn): no fly-in. */
  snapTo(x, y, z, yaw = null) {
    this.position.set(x, y, z);
    if (yaw !== null) this.rotation.y = yaw;
    this.target = null;
    this.yawTarget = null;
  }
}