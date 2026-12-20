// Ballistic solver for REQ-013 (mortar rounds) — pure module, no three import, unit-gated
// browser-free (the clip_normalize.js / anim_layers.js discipline).
//
// The game's aiming contract (author note #5, upgraded by REQ-013): an aimed shot lands on the
// cursor's aim point. Before, that was a pitch hack (point the velocity AT it, straight line);
// now rounds fly real parabolas under constant gravity, and the solver finds the launch velocity
// whose arc passes THROUGH the aim point — the guarantee becomes an invariant of the math, not a
// clamp. Out of solve range the caller falls back to the old straight pitch; hip fire (no aim
// point) flies flat and simply drops.
//
// Convention: `grav` is the DOWNWARD MAGNITUDE (positive). The engine's player gravity is signed
// (-25 = down); this module and the bullet integrator use the magnitude so the signs never mix.

/**
 * Solve a low-arc launch from (ox,oy,oz) that passes through (tx,ty,tz) under constant downward
 * gravity `grav` at fixed launch speed `speed`.
 *
 * Math: with horizontal distance R and height difference h, the launch elevation u = tanθ solves
 *   A·u² − R·u + (h + A) = 0,   A = grav·R² / (2·speed²)
 * (from h = R·tanθ − grav·R²·(1+tanθ²)/(2·speed²)). The minus root is the low/flat arc — the
 * fastest arrival, preferred for combat; the plus root is the high mortar lob. Discriminant < 0
 * means the target is out of range at this speed (the caller's fallback kicks in).
 *
 * @returns {{vx:number, vy:number, vz:number, t:number}|null} the launch velocity (total speed
 *   exactly `speed`) and the flight time to the target, or null when unreachable/degenerate.
 */
export function solveLaunch(ox, oy, oz, tx, ty, tz, speed, grav) {
  const dx = tx - ox;
  const dz = tz - oz;
  const h = ty - oy;
  const R2 = dx * dx + dz * dz;
  if (R2 < 1e-9 || speed <= 0 || grav <= 0) return null; // degenerate/vertical-only: caller falls back
  const R = Math.sqrt(R2);
  const A = grav * R2 / (2 * speed * speed);
  const D = R2 - 4 * A * (h + A);
  if (D < 0) return null; // out of range at this speed
  const u = (R - Math.sqrt(D)) / (2 * A); // low-arc root
  const cosT = 1 / Math.sqrt(1 + u * u);
  const vh = speed * cosT; // horizontal speed is constant through the flight
  const vy = speed * u * cosT; // may be negative (shooting down from height) — that's correct
  return { vx: vh * dx / R, vy, vz: vh * dz / R, t: R / vh };
}

/**
 * Sample the ballistic path from a launch state: `n` points (endpoints included) spread over
 * flight times [0, tEnd]. Used by the trajectory hint (the first third of a solved path) and by
 * the unit tests that prove the solver round-trips (path(t) lands on the target).
 */
export function samplePath(ox, oy, oz, vx, vy, vz, grav, tEnd, n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = tEnd * (i / (n - 1));
    pts.push([ox + vx * t, oy + vy * t - 0.5 * grav * t * t, oz + vz * t]);
  }
  return pts;
}

/**
 * Peak height of the flight (for gates: a mortar arc must actually rise above the muzzle).
 * The apex is where vy − grav·t = 0; rounds fired downward never rise (apex = start height).
 */
export function apexHeight(oy, vy, grav) {
  if (vy <= 0) return oy;
  return oy + (vy * vy) / (2 * grav);
}

/**
 * Focus-depth convergence for over-the-shoulder aim (REQ-014 playtest #6) — the horizontal
 * firing direction from the player toward a point `focusDepth` units ALONG the centre view ray.
 *
 * Why: the OTS shoulder rig keeps the camera ~OTS_RIGHT off the muzzle line, so a round fired
 * PARALLEL to the view axis misses the crosshair it was aimed with by that whole offset at close/
 * mid range. Converging the yaw onto a far point ON the ray bends the round toward where the
 * crosshair points. Converging onto the ground-HIT point instead is unstable: below the horizon
 * that hit lands close to or BEHIND the player (the camera is only ~2u up, ~4.6u back), swinging
 * the yaw up to ~165° ("dots rotate to the right, can't shoot below the horizon"). A fixed focus
 * depth on the ray is stable at every pitch — the correction stays a few degrees — and the round
 * still flies FORWARD under its own manual launch pitch.
 *
 * @param {number} ox,oz   centre-ray origin, horizontal (the camera position)
 * @param {number} dx,dz   centre-ray direction's horizontal components (NOT normalized — the raw
 *                         ray's x/z, so the focus point lands `focusDepth` along the real ray)
 * @param {number} px,pz   the player's horizontal position
 * @param {number} focusDepth  how far along the ray to converge (u)
 * @returns {[number,number]|null} the unit [x, z] aim direction, or null when the focus point is
 *   degenerate (at/behind the player) so the caller falls back to the raw view yaw.
 */
export function focusConvergedAim(ox, oz, dx, dz, px, pz, focusDepth) {
  const fx = ox + dx * focusDepth - px;
  const fz = oz + dz * focusDepth - pz;
  if (fx * fx + fz * fz < 0.25) return null; // focus point at/behind the player: degenerate
  const L = Math.hypot(fx, fz);
  return L > 1e-6 ? [fx / L, fz / L] : null;
}

/**
 * Straight-line aim (the 2026-12-19 trajectory revert): the velocity that flies DEAD STRAIGHT from
 * (bx,by,bz) toward (tx,ty,tz) at exactly `speed`. This is the geometry homing rounds use to
 * re-aim at the nearest foe on a bounce now that BULLET_GRAV=0 makes the old solveLaunch arc
 * decline, and the same "fire AT a point" shape as _shoot's straight-pitch fallback. Pure math,
 * unit-gated (tests/rounds.test.mjs).
 *
 * @returns {{vx:number,vy:number,vz:number}|null} velocity whose magnitude is exactly `speed`, or
 *   null when the target sits at the aim origin (degenerate — the caller keeps its current velocity).
 */
export function straightAim(bx, by, bz, tx, ty, tz, speed) {
  const dx = tx - bx, dy = ty - by, dz = tz - bz;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6 || !(speed > 0)) return null;
  return { vx: (dx / len) * speed, vy: (dy / len) * speed, vz: (dz / len) * speed };
}

/**
 * OTS direct fire (author playtest 2026-12-19): the velocity that flies from the muzzle
 * (bx,by,bz) toward the crosshair's resolved aim point (tx,ty,tz) at exactly `speed`, with the
 * volley's horizontal spread fanned about Y by `spread` radians.
 *
 * Why: the OTS shoulder rig keeps the camera behind/above the player, so a round launched along
 * the camera's OWN yaw/pitch (the old "aim ray") misses the crosshair target by that whole
 * parallax offset. Aiming the round AT the aim point — where the centre ray actually lands — makes
 * it fly to where the crosshair points, at every distance. The spread fans the horizontal
 * direction about Y and preserves the vertical slope to the target (matching the old yaw-fan
 * semantics: |v| stays exactly `speed`, the fan survives — (rx,dy,rz) keeps length len).
 *
 * @returns {{vx:number,vy:number,vz:number}|null} null when the target sits at the muzzle or
 *   speed is non-positive (degenerate — the caller falls back to the aim ray).
 */
export function spreadAim(bx, by, bz, tx, ty, tz, spread, speed) {
  const dx = tx - bx, dy = ty - by, dz = tz - bz;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6 || !(speed > 0)) return null;
  const ca = Math.cos(spread), sa = Math.sin(spread);
  const rx = dx * ca + dz * sa; // fan the horizontal direction about Y by `spread`
  const rz = dz * ca - dx * sa;
  return { vx: (rx / len) * speed, vy: (dy / len) * speed, vz: (rz / len) * speed };
}

/**
 * Minimum FORWARD distance (u, measured along the view direction from the muzzle) an OTS resolved
 * aim point must have to be aimed at directly (BUG-017, player report 2026-12-19). Below the
 * horizon the centre ray from the shoulder camera (~2u up, ~4.6u back) lands on the deck/plane
 * BEHIND the player, and aiming the round at that point fires it sideways/backwards — the ~165°
 * degenerate `focusConvergedAim`'s docs record for the yaw. When the aim point doesn't reach this
 * far forward, the shot flies along the aim ray instead (the stable pre-regression behavior).
 */
export const OTS_AIM_MIN_FWD = 1.5;

/**
 * BUG-021 (player report 2026-12-19): where the OTS centre ray ACTUALLY lands — the nearest
 * SURFACE under the crosshair. A deck top the ray crosses (within its footprint) wins; otherwise
 * the ground plane at `groundY` (the island floor, y=0). Returns null when the ray reaches no
 * surface (aimed at/above the horizon) — the caller then uses a far point along the ray.
 *
 * Why not the old y=AIM_PLANE_Y "aim plane": that plane sat level with the muzzle (GUN_Y=1.05 vs
 * plane 1.0). Before REQ-021 rounds flew mortar arcs and gravity dropped them from the plane onto
 * the floor the crosshair marked; when REQ-021 made rounds fly dead straight (BULLET_GRAV=0, no
 * arc), a shallow down-aim left the barrel nearly horizontal and the round sailed 40-130u PAST the
 * ground under the crosshair, drifting 5-21° sideways by the shoulder-camera offset. The
 * `c34d818` playtest note always specified "the ray's ground/deck hit"; the plane was a
 * mortar-arc-era proxy that assumed gravity would finish the drop. Restoring the surface hit makes
 * the straight round descend ONTO the point the crosshair marks (and re-enables ground impact).
 *
 * Pure math, unit-gated (tests/rounds.test.mjs: the BUG-021 shallow-down gates).
 *
 * @param {number} ox,oy,oz  ray origin (the OTS camera)
 * @param {number} dx,dy,dz  ray direction
 * @param {Array<{x:number,z:number,hw:number,hd:number,h:number}>} decks  platforms to land on
 * @param {number} groundY   ground-plane height (island floor)
 * @returns {number[]|null}  [x,y,z] surface hit, or null when the ray reaches no surface
 */
export function surfaceAimPoint(ox, oy, oz, dx, dy, dz, decks, groundY) {
  if (!(dy < -0.02)) return null; // not descending toward a surface (horizon or above)
  const tGround = (groundY - oy) / dy;
  let bestT = (Number.isFinite(tGround) && tGround >= 0) ? tGround : Infinity;
  let aimY = groundY;
  for (const dk of decks) {
    const td = (dk.h - oy) / dy;
    if (!Number.isFinite(td) || td < 0 || td >= bestT) continue; // deck above the camera / behind / no nearer
    const px = ox + dx * td;
    const pz = oz + dz * td;
    if (Math.abs(px - dk.x) <= dk.hw && Math.abs(pz - dk.z) <= dk.hd) { bestT = td; aimY = dk.h; }
  }
  if (bestT === Infinity) return null; // the ray reaches no surface
  return [ox + dx * bestT, aimY, oz + dz * bestT];
}

/**
 * The OTS direct-fire shot velocity (author playtest 2026-12-19, then BUG-017): fly to WHERE THE
 * CROSSHAIR POINTS — the resolved aim point, where the centre ray actually lands — but only when
 * that point is FORWARD. The shoulder rig sits behind/above the muzzle, so a launch parallel to
 * the camera ray misses the crosshair target by that whole parallax offset; but below the horizon
 * the ray's deck/plane hit lands behind the player, and aiming at THAT reversed the shot
 * (BUG-017: "aiming downwards makes shots fire to the side and backwards"). The gate: aim point
 * at least OTS_AIM_MIN_FWD forward of the muzzle along the view direction → `spreadAim` at it
 * (spread fans about Y, speed and vertical slope preserved); otherwise — or with no aim point —
 * the aim ray from the muzzle at view yaw + pitch, always forward, never backwards.
 *
 * Pure math, unit-gated (tests/rounds.test.mjs: the BUG-017 repro gates + the arrival contract).
 *
 * @param {number[]} muzzle        [x,y,z] launch position (offset 0.6u along the fanned dir)
 * @param {number[]} aim           [x,z] view forward horizontal (focus-converged yaw; normalized here)
 * @param {number[]|null} aimPt    resolved aim point [x,y,z], or null (old client / stick fallback)
 * @param {number} aimPitch        aim pitch in rad (finite — the caller's `direct` gate guarantees it)
 * @param {number} spread          per-pellet fan angle about Y (rad)
 * @param {number} speed           launch speed (u/s), preserved exactly in both branches
 * @returns {{vx:number,vy:number,vz:number}}
 */
export function otsShotVelocity(muzzle, aim, aimPt, aimPitch, spread, speed) {
  const al = Math.hypot(aim[0], aim[1]);
  const ax = al > 1e-6 ? aim[0] / al : 0;
  const az = al > 1e-6 ? aim[1] / al : 1;
  if (aimPt) {
    const fwd = (aimPt[0] - muzzle[0]) * ax + (aimPt[2] - muzzle[2]) * az;
    if (fwd >= OTS_AIM_MIN_FWD) {
      const v = spreadAim(muzzle[0], muzzle[1], muzzle[2], aimPt[0], aimPt[1], aimPt[2], spread, speed);
      if (v) return v;
    }
  }
  // aim-ray fallback: view yaw + pitch from the muzzle — always forward, never backwards
  const ang = Math.atan2(ax, az) + spread;
  const cp = Math.cos(aimPitch);
  return { vx: Math.sin(ang) * cp * speed, vy: Math.sin(aimPitch) * speed, vz: Math.cos(ang) * cp * speed };
}