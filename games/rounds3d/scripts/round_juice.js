// Round-flow juice (POLISH-PLAN §E) — purely local cosmetics, never synced state (invariant 5).
// Two effects, both derived from facts every tab already has, so zero wire change:
//   - pad pulse: expanding shockwave rings at each spawn pad on the round-start GO — the same
//     per-tab moment the countdown's GO! flashes from (`_flashGo`: authority from `_startRound`,
//     clients from the `round_start` event), so every screen sees the round kick off together;
//   - sudden-death rim: an additive glow ring hugging the island rim that breathes while the
//     round is in sudden death. The authority's `sd` event reaches every tab; the flag (and the
//     glow) reset at the next GO.
// Raw three in a Node3D — the decor/bullet-view pattern. The arena scene keeps its own materials
// untouched: the rim glow is its own additive mesh rather than surgery on the shared stone trim,
// and it scales against the LIVE island binding so an arena swap re-hugs the new rim for free.
import * as THREE from 'three';
import { Node3D } from 'draum';
import { ISLAND, SPAWNS } from './level.js';

const PULSE_N = 8;      // spawn slots — the pool is sized to the ring (ids map modulo the list)
const PULSE_LIFE = 0.7; // seconds a pulse ring takes to expand + fade
const PULSE_R0 = 0.9;   // starts at the spawn-disc radius...
const PULSE_R1 = 2.6;   // ...and expands to this
const RIM_TUBE = 0.012; // thin at unit radius; scales up with the island (≈0.14u at r=12)
const PULSE_COLOR = '#ffd75e'; // the same gold the round-win wash uses
const RIM_COLOR = '#ff5a3c';   // hot — sudden death is the "finish it" state

export class RoundJuice extends Node3D {
  _pulses = []; // { mesh, t } — the active pulse animations
  _pool = [];   // pre-created ring meshes, hidden when idle
  _rim = null;  // additive glow ring at the island rim
  _rimOn = false;
  _t = 0;

  ready() {
    this.group = new THREE.Group();
    this.add(this.group);
    // pulse pool: flat rings lying on the ground, additive so they read as light, not geometry
    const geo = new THREE.RingGeometry(0.94, 1, 40);
    geo.rotateX(-Math.PI / 2); // RingGeometry lies in XY; stand it flat on the ground plane
    for (let i = 0; i < PULSE_N; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: PULSE_COLOR, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this._pool.push(mesh);
    }
    // rim glow: torus hugging the rim curb, breathing while sudden death is on
    const rimGeo = new THREE.TorusGeometry(1, RIM_TUBE, 8, 72);
    rimGeo.rotateX(Math.PI / 2); // flat on the ground, XZ is the ring plane
    const rimMat = new THREE.MeshBasicMaterial({
      color: RIM_COLOR, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this._rim = new THREE.Mesh(rimGeo, rimMat);
    this._rim.visible = false;
    this.group.add(this._rim);
  }

  /** Round-start GO: shockwave rings at every live spawn pad (all tabs call this from _flashGo). */
  padPulse() {
    const n = Math.min(SPAWNS.length, this._pool.length);
    for (let i = 0; i < n; i++) {
      const mesh = this._pool[i];
      const [x, z] = SPAWNS[i];
      mesh.position.set(x, 0.06, z); // just above the slot-colour spawn disc
      mesh.visible = true;
      this._pulses.push({ mesh, t: 0 });
    }
  }

  /** Sudden-death rim glow on/off (the `sd` event / authority flag; resets at the next GO). */
  setSudden(on) {
    this._rimOn = !!on;
    this._rim.visible = this._rimOn;
    if (!this._rimOn) this._rim.material.opacity = 0;
  }

  process(dt) {
    this._t += dt;
    // pulse rings: ease-out expand + fade over PULSE_LIFE, then hide (the pool is reusable)
    for (let i = this._pulses.length - 1; i >= 0; i--) {
      const p = this._pulses[i];
      p.t += dt;
      const k = p.t / PULSE_LIFE;
      if (k >= 1) {
        p.mesh.visible = false;
        this._pulses.splice(i, 1);
        continue;
      }
      const r = PULSE_R0 + (PULSE_R1 - PULSE_R0) * (1 - (1 - k) * (1 - k));
      p.mesh.scale.setScalar(r);
      p.mesh.material.opacity = 0.85 * (1 - k);
    }
    // rim glow: breathe (opacity + a hair of radius) while on; scale tracks the LIVE island.
    // y sits ABOVE the curb's top (~0.32 for tube 0.3 at y 0.02) — at ground level the glow
    // torus is buried inside the curb mesh and never renders.
    if (this._rimOn) {
      const breathe = 0.5 + 0.5 * Math.sin(this._t * 5);
      this._rim.material.opacity = 0.3 + 0.35 * breathe;
      const r = ISLAND.r - 0.15; // the rim curb's own radius (torus built at unit radius)
      this._rim.scale.setScalar(r);
      this._rim.position.set(ISLAND.x, 0.36, ISLAND.z);
    }
  }
}