// One pooled bullet visual. The game script assigns targets from authoritative state (a snapshot on
// clients, the live sim on the host); this node only smooths toward them and scales with bullet size.
// Bullets are decoration — hits are resolved by the authority alone (AGENTS.md invariants 1–2).
//
// The look is card-legible: kind bits (snapshot `k`, same layout as _shoot's flags) tint a glowing
// core + additive halo + a velocity-stretched tail, so explosive/homing/piercing rounds read at a
// glance mid-fight. A spawn flash pops when the view is first assigned (the muzzle moment).
// Damage adds a second axis of menace: the snapshot `dm` scalar (damage ÷ base) grows the round,
// shifts it toward ember red, brightens it and quickens its pulse — heavier rounds LOOK threatening
// before they land. Both axes degrade alone: old peers ignore unknown fields and render base looks.
import * as THREE from 'three';
import { Node3D } from 'draum';

/** Kind bits → look. Priority explosive > homing > pierce; plain rounds stay warm amber. */
export const KIND_COLORS = ['#ffb03a', '#ff4d2e', '#b06cff', '#ff8a2e', '#4ad8ff', '#ff6a4a', '#c06cff', '#7ae2ff'];
// State bit above the card-kind triad (snapshot `k`): 16 parried. It outranks the card tint — a
// round relaunched by a block reads "that is YOUR round, coming back". Old builds mask with &7 and
// simply tint it like their card kind: additive bits degrade, never break (AGENTS.md).
export const PARRY_COLOR = '#fff3c4';  // hot gold: relaunched at its fired speed, aimed at its old shooter
export const kindColor = (k) => KIND_COLORS[k & 7] ?? KIND_COLORS[0];
const EMBER = new THREE.Color('#ff2d16'); // damage threat lerps every tint this far toward anger (capped)

// Shared GPU resources: one glow gradient, one core sphere, one tapered tail cone. Per-view state is
// tiny (materials clone the tint); geometry/texture count stays constant for the whole pool.
let shared = null;
function resources() {
  if (shared) return shared;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  shared = {
    glow: new THREE.CanvasTexture(c),
    core: new THREE.SphereGeometry(0.16, 12, 8),
    // tapered tail: base at origin (y=0), tip at y=1 — oriented backward along velocity
    tail: new THREE.CylinderGeometry(0.025, 0.11, 1, 6, 1, true).translate(0, 0.5, 0),
  };
  return shared;
}

const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();

export class BulletView extends Node3D {
  tgt = null; // [x, y, z] to smooth toward, or null when unassigned
  bs = 1;     // target scale relative to the base bullet radius
  kind = 0;   // last setKind bits (drives tint, tail length bias, homing pulse)
  th = 1;     // last threat scalar (damage ÷ base weapon damage; visuals clamp past ×3)

  ready() {
    this.visible = false;
    const R = resources();
    this.group = new THREE.Group();
    this.add(this.group);

    this.coreMat = new THREE.MeshStandardMaterial({ color: KIND_COLORS[0], emissive: KIND_COLORS[0], emissiveIntensity: 1.6, roughness: 0.35 });
    this.core = new THREE.Mesh(R.core, this.coreMat);
    this.group.add(this.core);

    this.glowMat = new THREE.SpriteMaterial({ map: R.glow, color: KIND_COLORS[0], transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
    this.glow = new THREE.Sprite(this.glowMat);
    this.group.add(this.glow);

    this.tailMat = new THREE.MeshBasicMaterial({ color: KIND_COLORS[0], transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.tail = new THREE.Mesh(R.tail, this.tailMat);
    this.tail.visible = false;
    this.group.add(this.tail);

    this._prev = new THREE.Vector3();
    this._flash = 0; // spawn pop, decays in process
    this._t = 0;
    this.setKind(0);
  }

  /** Recolor for the card kind + parry state (bits: 1 explosive, 2 homing, 4 pierce, 16 parried) and
   *  the damage threat scalar. Heavier rounds fill more space and lerp toward ember red — capped so a
   *  stacked-damage build still reads as its kind's color at a glance. */
  setKind(k, th = 1) {
    th = Math.max(1, th || 1);
    if (k === this.kind && th === this.th && this.coreMat) return;
    this.kind = k; // keep the full word: process() bit-tests state on it every frame
    this.th = th;
    const heat = Math.min(0.45, 0.3 * (th - 1));
    const c = new THREE.Color((k & 16) ? PARRY_COLOR : kindColor(k & 7)).lerp(EMBER, heat);
    this.coreMat.color.copy(c);
    this.coreMat.emissive.copy(c);
    this.glowMat.color.copy(c);
    this.tailMat.color.copy(c);
    // explosive reads chunkier, pierce reads slivers — shape carries the tint's meaning; threat adds bulk on top
    const wide = (k & 1) ? 1.25 : 1;
    const slim = (k & 4) ? 0.72 : 1;
    const grow = 1 + Math.min(0.5, 0.35 * (th - 1));
    this.core.scale.set(slim * wide * grow, wide * grow, slim * wide * grow);
  }

  /** Muzzle pop: the halo blooms and fades out over ~150 ms (called once per assignment). */
  flash() {
    this._flash = 1;
  }

  process(dt) {
    if (!this.tgt || !this.group) return;
    this._t += dt;
    const k = Math.min(1, dt * 22);
    this.position.x += (this.tgt[0] - this.position.x) * k;
    this.position.y += (this.tgt[1] - this.position.y) * k;
    this.position.z += (this.tgt[2] - this.position.z) * k;
    const s = this.scale.x + (this.bs - this.scale.x) * k;
    this.scale.setScalar(s);

    // velocity from our own smoothing — authority snaps give true speed, clients give the smoothed
    // apparent one; either way the tail streams backward along actual rendered motion
    _v.set(this.position.x - this._prev.x, this.position.y - this._prev.y, this.position.z - this._prev.z);
    this._prev.set(this.position.x, this.position.y, this.position.z);
    const spd = dt > 0 ? _v.length() / dt : 0;

    // glow: base pulse + homing shimmer + spawn flash bloom. Threat adds continuous menace: the
    // halo swells, brightens and beats faster as damage scales (clamped past ×3 so stacked builds
    // stay dramatic instead of strobing)
    this._flash = Math.max(0, this._flash - dt * 6.5);
    const tt = Math.min(2, this.th - 1); // 0 at base damage, capped at ×3 damage
    const amp = 0.06 + Math.min(0.2, 0.14 * tt) + ((this.kind & 2) ? 0.12 : 0);
    const pulse = 1 + Math.sin(this._t * (14 + 9 * tt)) * amp;
    const gs = (0.9 + this._flash * 1.5 + 0.35 * tt) * pulse;
    this.glow.scale.setScalar(gs);
    this.glowMat.opacity = Math.min(1, 0.75 + this._flash * 0.25 + 0.1 * tt);
    this.coreMat.emissiveIntensity = 1.6 + this._flash * 2.5 + 1.3 * tt;

    // tail: hidden when nearly still, else tapered cone behind the direction of travel
    if (spd > 3) {
      _v.normalize().negate(); // backward along motion
      this.tail.visible = true;
      _q.setFromUnitVectors(UP, _v);
      this.tail.quaternion.copy(_q);
      const len = Math.min(4, 0.35 + spd * 0.055) * (this.kind & 4 ? 1.5 : 1); // pierce streaks long
      this.tail.scale.set(1, len, 1);
      this.tailMat.opacity = Math.min(0.85, 0.28 + Math.min(0.25, spd * 0.004) + this._flash * 0.3 + 0.1 * tt);
    } else {
      this.tail.visible = false;
    }
  }

  /** Assign without smoothing (authority tab: the sim position is truth right now). */
  snapTo(x, y, z, scale = 1) {
    const first = !this.tgt;
    this.position.set(x, y, z);
    if (this.group) this._prev.set(x, y, z); // no phantom velocity across a teleport
    this.scale.setScalar(scale);
    this.bs = scale;
    this.tgt = [x, y, z];
    void first;
  }

  release() {
    this.visible = false;
    this.tgt = null;
    if (this.tail) this.tail.visible = false;
    this._flash = 0;
  }
}