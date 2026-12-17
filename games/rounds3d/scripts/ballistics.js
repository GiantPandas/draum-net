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