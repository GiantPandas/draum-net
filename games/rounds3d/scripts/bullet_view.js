import { Node3D } from 'draum';

/**
 * One pooled bullet visual. The game script assigns targets from authoritative state (a snapshot on
 * clients, the live sim on the host); this node only smooths toward them and scales with bullet size.
 * Bullets are decoration — hits are resolved by the authority alone (AGENTS.md invariants 1–2).
 */
export class BulletView extends Node3D {
  tgt = null; // [x, y, z] to smooth toward, or null when unassigned
  bs = 1;     // target scale relative to the base bullet radius

  ready() {
    this.visible = false;
  }

  process(dt) {
    if (!this.tgt) return;
    const k = Math.min(1, dt * 22);
    this.position.x += (this.tgt[0] - this.position.x) * k;
    this.position.y += (this.tgt[1] - this.position.y) * k;
    this.position.z += (this.tgt[2] - this.position.z) * k;
    const s = this.scale.x + (this.bs - this.scale.x) * k;
    this.scale.setScalar(s);
  }

  /** Assign without smoothing (authority tab: the sim position is truth right now). */
  snapTo(x, y, z, scale = 1) {
    this.position.set(x, y, z);
    this.scale.setScalar(scale);
    this.bs = scale;
    this.tgt = null;
  }

  release() {
    this.visible = false;
    this.tgt = null;
  }
}