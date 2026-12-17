// Trajectory hint (REQ-013 piece 3) — purely local cosmetics, never synced state (invariant 5).
// A dotted arc from the muzzle showing the FIRST THIRD of the solved mortar path: the reticle says
// *where*, the arc says *how*. Each tab solves and draws its OWN player's hint from its own aim
// state (same discipline as the reticle — zero wire), so Fastball's hint is visibly flatter for
// free (the solve uses the current bullet speed). Dots fade along the path: strongest at the
// muzzle, faintest at the third-mark — it reads as a hint, not a solution (the landing point is
// never drawn). Raw three in a Node3D — the round_juice/decor pattern.
import * as THREE from 'three';
import { Node3D } from 'draum';

export const DOTS = 10;        // pool size — the caller samples exactly this many points
const DOT_R = 0.055;        // dot radius (units) — reads as a dotted line, not a beam
const OP_MAX = 0.55;        // opacity at the muzzle end…
const OP_MIN = 0.14;        // …fading to this at the third-mark end
const COLOR = '#ffe9b8';    // soft warm white — visible on the bright island, not gaudy

export class TrajHint extends Node3D {
  _dots = [];
  _shown = 0;

  ready() {
    this.group = new THREE.Group();
    this.add(this.group);
    const geo = new THREE.SphereGeometry(DOT_R, 8, 6);
    for (let i = 0; i < DOTS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: COLOR, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this._dots.push(mesh);
    }
  }

  /**
   * Position the dot pool along `points` (sampled path, muzzle end first). Extra dots hide;
   * opacity fades linearly along the drawn span. The caller re-solves + re-sets every frame, so
   * the hint tracks the cursor live; `hide()` clears it when there's nothing to show.
   */
  setPath(points) {
    const n = Math.min(points.length, this._dots.length);
    for (let i = 0; i < this._dots.length; i++) {
      const mesh = this._dots[i];
      if (i < n) {
        const [x, y, z] = points[i];
        mesh.position.set(x, y, z);
        mesh.material.opacity = OP_MAX + (OP_MIN - OP_MAX) * (n > 1 ? i / (n - 1) : 0);
        mesh.visible = true;
      } else {
        mesh.visible = false;
      }
    }
    this._shown = n;
  }

  /** Nothing to hint (dead, spectating, no aim point, out of solve range): clear the dots. */
  hide() {
    for (const mesh of this._dots) mesh.visible = false;
    this._shown = 0;
  }
}