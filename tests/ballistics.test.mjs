// REQ-013 gate: the ballistic solver contract, pure-math level (no three, no DOM — unit lane
// stays browser-free, same discipline as clips.test.mjs / anim-layers.test.mjs). The properties
// that matter:
//   1. ROUND-TRIP: the solved launch's parabola passes THROUGH the aim point at the solver's own
//      flight time — the "impacts where the reticle was" guarantee, as math.
//   2. SPEED: the launch velocity's magnitude is exactly the weapon speed (arcs don't cheat speed).
//   3. LOW ARC: the minus root wins — fastest arrival; the high mortar lob is a different (slower)
//      solution the game deliberately does not use.
//   4. RANGE: out-of-range targets return null (the caller's straight-pitch fallback takes over);
//      degenerate vertical geometry returns null too.
//   5. STRAIGHT TRAJECTORY (author playtest 2026-12-19): the game now fires DEAD STRAIGHT —
//      BULLET_GRAV is 0, so the solver declines (null) and _shoot falls through to the
//      straight-pitch fallback. The solver math above is retained (pinned at TEST_GRAV) for reuse.
import test from 'node:test';
import assert from 'node:assert/strict';
import { solveLaunch, samplePath, apexHeight, focusConvergedAim } from '../games/rounds3d/scripts/ballistics.js';
import { WEAPON, BULLET_GRAV, GUN_Y } from '../games/rounds3d/scripts/level.js';

const EPS = 1e-6;
// The solver is pure math, pinned at a representative gravity INDEPENDENT of the game's current
// BULLET_GRAV (0 = straight trajectories since the 2026-12-19 revert). The game-facing straight-
// shot contract is pinned separately in the "fires straight" test below.
const TEST_GRAV = 25;

// 1. ROUND-TRIP across the geometries combat actually produces: flat ground shots, lobs UP to a
// deck, drops DOWN from height, and mixed 3D diagonals.
test('solved launch lands on the aim point (round-trip)', () => {
  const cases = [
    { o: [0, GUN_Y, 0], t: [12, 0, 0], s: 26 },        // flat 12u
    { o: [0, GUN_Y, 0], t: [20, 0, 5], s: 26 },        // diagonal 20u-ish
    { o: [0, 0.7, 0], t: [8, 6.7, 0], s: 26 },         // up onto a deck (deck top ~6u + GUN_Y)
    { o: [0, 6.7, 0], t: [10, GUN_Y, -6], s: 26 },     // down from a deck to the island
    { o: [-6, GUN_Y, 8], t: [9, 0.7, -11], s: 34 },    // Fastball-ish speed, mixed 3D
  ];
  for (const { o, t, s } of cases) {
    const sol = solveLaunch(o[0], o[1], o[2], t[0], t[1], t[2], s, TEST_GRAV);
    assert.ok(sol, `reachable: ${JSON.stringify({ o, t, s })}`);
    const pts = samplePath(o[0], o[1], o[2], sol.vx, sol.vy, sol.vz, TEST_GRAV, sol.t, 2);
    const end = pts[pts.length - 1];
    assert.ok(Math.abs(end[0] - t[0]) < EPS && Math.abs(end[1] - t[1]) < EPS && Math.abs(end[2] - t[2]) < EPS,
      `lands on target: got ${end}, want ${t}`);
  }
});

// 2. SPEED: |v| === speed exactly (the arc is geometry, not a speed bonus).
test('launch speed is preserved exactly', () => {
  const sol = solveLaunch(0, GUN_Y, 0, 15, 0, 8, WEAPON.speed, TEST_GRAV);
  const mag = Math.hypot(sol.vx, sol.vy, sol.vz);
  assert.ok(Math.abs(mag - WEAPON.speed) < EPS, `|v|=${mag} vs speed=${WEAPON.speed}`);
});

// 3. LOW ARC: the minus root is the fast arrival; recompute the plus root and assert we beat it.
test('solver picks the low (fast) arc, not the mortar lob', () => {
  const R = 18, h = 0, s = 26, g = TEST_GRAV;
  const A = g * R * R / (2 * s * s);
  const D = R * R - 4 * A * (h + A);
  const uLow = (R - Math.sqrt(D)) / (2 * A);
  const uHigh = (R + Math.sqrt(D)) / (2 * A);
  const tLow = R / (s / Math.sqrt(1 + uLow * uLow));
  const tHigh = R / (s / Math.sqrt(1 + uHigh * uHigh));
  const sol = solveLaunch(0, GUN_Y, 0, R, GUN_Y, 0, s, g);
  assert.ok(Math.abs(sol.t - tLow) < EPS, `flight time is the low-arc one`);
  assert.ok(sol.t < tHigh, 'low arc arrives before the high lob');
});

// 4. RANGE + degenerates: null means "fall back to the straight pitch".
test('out-of-range and degenerate geometry return null', () => {
  // max range at 45° = s²/g = 26²/25 ≈ 27u — 34u across the void is unreachable
  assert.equal(solveLaunch(0, GUN_Y, 0, 34, GUN_Y, 0, WEAPON.speed, TEST_GRAV), null);
  assert.ok(solveLaunch(0, GUN_Y, 0, 24, GUN_Y, 0, WEAPON.speed, TEST_GRAV), '24u is reachable');
  assert.equal(solveLaunch(0, GUN_Y, 0, 0, GUN_Y + 10, 0, 26, TEST_GRAV), null, 'vertical-only is degenerate');
  assert.equal(solveLaunch(0, 1, 0, 10, 1, 0, 0, 25), null, 'zero speed');
  assert.equal(solveLaunch(0, 1, 0, 10, 1, 0, 26, 0), null, 'zero gravity');
});

// 5. STRAIGHT TRAJECTORY (author playtest 2026-12-19): the game fires dead straight — no mortar
// arcs. BULLET_GRAV is 0, so the solver DECLINES at the game's setting and _shoot falls through to
// the straight-pitch fallback (velocity AT the aim point). This pins the design contract; the
// solver math itself stays pinned at TEST_GRAV above, so re-enabling arcs is a deliberate act.
test('the game fires straight: BULLET_GRAV is 0 (no mortar arcs)', () => {
  assert.equal(BULLET_GRAV, 0, 'bullet gravity is 0 — straight trajectories');
  assert.equal(solveLaunch(0, GUN_Y, 0, 20, 0, 0, WEAPON.speed, BULLET_GRAV), null,
    'solver declines at BULLET_GRAV=0 → straight-pitch fallback fires');
});

// samplePath shape: endpoints exact, the arc bulges ABOVE the straight chord (a loft, not a dive).
test('samplePath spans [0, tEnd] and bulges above the chord', () => {
  const sol = solveLaunch(0, GUN_Y, 0, 16, 0, 0, WEAPON.speed, TEST_GRAV);
  const pts = samplePath(0, GUN_Y, 0, sol.vx, sol.vy, sol.vz, TEST_GRAV, sol.t, 9);
  assert.equal(pts.length, 9);
  assert.ok(Math.abs(pts[0][1] - GUN_Y) < EPS, 'first point is the muzzle');
  assert.ok(Math.abs(pts[8][0] - 16) < EPS, 'last point is the aim point');
  const midY = pts[4][1];
  const chordY = GUN_Y + (0 - GUN_Y) * 0.5; // straight line midpoint height
  assert.ok(midY > chordY + 0.5, `arc midpoint (${midY.toFixed(2)}) bulges above the chord (${chordY})`);
});

/**
 * REQ-014 playtest #6 gate: OTS focus-depth convergence. The shoulder rig puts the camera ~OTS_RIGHT
 * off the muzzle line, so firing PARALLEL to the view axis misses the crosshair by that offset. The
 * fix converges the yaw onto a point OTS_FOCUS_DEPTH along the centre ray. These pin the two facts
 * that matter: (1) the correction is a gentle few degrees at EVERY pitch — the old ground-hit-point
 * convergence swung the yaw up to ~165° below the horizon ("dots rotate to the right, can't shoot
 * below the horizon"); (2) the converged direction genuinely aims at the focus point (the round's
 * horizontal line passes through it), so the bullet flies where the crosshair points.
 * Rig mirrors rounds_game.js: camera OTS_DIST behind, OTS_HEIGHT up, OTS_RIGHT to the shoulder.
 */
const OTS_DIST = 4.6, OTS_HEIGHT = 2.05, OTS_RIGHT = 0.62, OTS_FOCUS = 20;
const OTS_PITCH_MIN = -1.05, OTS_PITCH_MAX = 1.25; // mirrors rounds_game.js clamps (rad)

// Build the centre ray for a player at the origin facing +z (yaw=0), at a given pitch.
function otsRay(pitch) {
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  // post-flip right-shoulder: camera x = -cy*R = -R (yaw 0), z = -cy*D = -D
  return { ox: -OTS_RIGHT, oz: -OTS_DIST, dx: 0, dy: sp, dz: cp };
}

test('OTS convergence stays a gentle few degrees below the horizon — no swing (playtest #6)', () => {
  // THE bug region: aiming BELOW the horizon, where the old ground-hit-point convergence landed
  // the aim point behind the player and swung the yaw up to ~165°. The focus-depth fix must keep
  // the correction a few degrees here at every down-pitch.
  for (let p = OTS_PITCH_MIN; p <= 0 + 1e-9; p += 0.02) {
    const r = otsRay(p);
    const aim = focusConvergedAim(r.ox, r.oz, r.dx, r.dz, 0, 0, OTS_FOCUS);
    assert.ok(aim, `pitch ${p.toFixed(2)} rad produces an aim`);
    const swingDeg = Math.abs(Math.atan2(aim[0], aim[1])) * 180 / Math.PI; // raw view yaw is 0
    assert.ok(swingDeg < 10, `pitch ${(p * 180 / Math.PI).toFixed(0)}°: converged yaw swings ${swingDeg.toFixed(1)}° (must stay gentle below the horizon)`);
    assert.ok(Math.abs(Math.hypot(aim[0], aim[1]) - 1) < EPS, 'aim is a unit direction');
  }
});

test('OTS convergence never approaches the old ~165° blowup anywhere in the pitch clamp', () => {
  // Full clamp sweep. Up-pitch bends grow (the focus point's horizontal reach shrinks) but the
  // shot is near-vertical there so the bend is inert; the bound just proves no swing ever nears
  // the old hit-point bug. Down-pitch is separately pinned < 10° above.
  for (let p = OTS_PITCH_MIN; p <= OTS_PITCH_MAX + 1e-9; p += 0.02) {
    const r = otsRay(p);
    const aim = focusConvergedAim(r.ox, r.oz, r.dx, r.dz, 0, 0, OTS_FOCUS);
    assert.ok(aim, `pitch ${p.toFixed(2)} rad produces an aim`);
    const swingDeg = Math.abs(Math.atan2(aim[0], aim[1])) * 180 / Math.PI;
    assert.ok(swingDeg < 25, `pitch ${(p * 180 / Math.PI).toFixed(0)}°: swing ${swingDeg.toFixed(1)}° must stay far from the old ~165° blowup`);
  }
});

test('OTS convergence bends toward the crosshair line, not away (parallax fix)', () => {
  // At yaw=0 the crosshair's vertical line sits at x = -OTS_RIGHT (the camera's x). The player is
  // at x=0, so a correct convergence bends the aim toward NEGATIVE x (toward the crosshair line).
  const r = otsRay(0);
  const aim = focusConvergedAim(r.ox, r.oz, r.dx, r.dz, 0, 0, OTS_FOCUS);
  assert.ok(aim[0] < 0, `aim bends toward the crosshair line (x=${aim[0].toFixed(3)} < 0)`);
  // and the bend is small (the parallax angle), not a hard turn
  assert.ok(aim[0] > -0.2, `bend is the gentle parallax angle (x=${aim[0].toFixed(3)})`);
});

test('OTS converged direction actually aims at the focus point on the ray', () => {
  // the round's horizontal line from the player along `aim` must pass through the focus point
  // F = camera + rayDir*FOCUS (that is the definition of convergence — pin it as math).
  for (const p of [0, -0.4, -0.8, 0.6]) {
    const r = otsRay(p);
    const fx = r.ox + r.dx * OTS_FOCUS, fz = r.oz + r.dz * OTS_FOCUS;
    const aim = focusConvergedAim(r.ox, r.oz, r.dx, r.dz, 0, 0, OTS_FOCUS);
    // player(0,0) + t*aim passes through F at t = |F|: cross product of aim and F must be ~0
    const cross = aim[0] * fz - aim[1] * fx;
    assert.ok(Math.abs(cross) < 1e-9, `pitch ${p}: aim line passes through the focus point (cross=${cross})`);
    // and F is forward of the player (t > 0), i.e. the round flies forward, not backward
    const t = aim[0] * fx + aim[1] * fz;
    assert.ok(t > 0, `focus point is forward (t=${t.toFixed(2)})`);
  }
});

test('OTS convergence returns null on a degenerate focus point (safety net)', () => {
  // focus point landing at/behind the player (within 0.5u) => null, caller falls back to raw yaw
  assert.equal(focusConvergedAim(0, 0, 0, 1, 0, 0, 0), null, 'focus at the player is degenerate');
  assert.equal(focusConvergedAim(0.1, 0, 0, 0, 0, 0, 5), null, 'focus within 0.5u of the player');
  assert.ok(focusConvergedAim(0, 0, 0, 1, 0, 0, 5), 'a clear forward focus point converges');
});