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
//   5. GAME TUNING: at the real weapon speed + BULLET_GRAV, ring-scale combat distances are
//      reachable AND visibly arced (apex above the muzzle) — the mortar feel is pinned, not hoped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { solveLaunch, samplePath, apexHeight } from '../games/rounds3d/scripts/ballistics.js';
import { WEAPON, BULLET_GRAV, GUN_Y } from '../games/rounds3d/scripts/level.js';

const EPS = 1e-6;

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
    const sol = solveLaunch(o[0], o[1], o[2], t[0], t[1], t[2], s, BULLET_GRAV);
    assert.ok(sol, `reachable: ${JSON.stringify({ o, t, s })}`);
    const pts = samplePath(o[0], o[1], o[2], sol.vx, sol.vy, sol.vz, BULLET_GRAV, sol.t, 2);
    const end = pts[pts.length - 1];
    assert.ok(Math.abs(end[0] - t[0]) < EPS && Math.abs(end[1] - t[1]) < EPS && Math.abs(end[2] - t[2]) < EPS,
      `lands on target: got ${end}, want ${t}`);
  }
});

// 2. SPEED: |v| === speed exactly (the arc is geometry, not a speed bonus).
test('launch speed is preserved exactly', () => {
  const sol = solveLaunch(0, GUN_Y, 0, 15, 0, 8, WEAPON.speed, BULLET_GRAV);
  const mag = Math.hypot(sol.vx, sol.vy, sol.vz);
  assert.ok(Math.abs(mag - WEAPON.speed) < EPS, `|v|=${mag} vs speed=${WEAPON.speed}`);
});

// 3. LOW ARC: the minus root is the fast arrival; recompute the plus root and assert we beat it.
test('solver picks the low (fast) arc, not the mortar lob', () => {
  const R = 18, h = 0, s = 26, g = BULLET_GRAV;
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
  assert.equal(solveLaunch(0, GUN_Y, 0, 34, GUN_Y, 0, WEAPON.speed, BULLET_GRAV), null);
  assert.ok(solveLaunch(0, GUN_Y, 0, 24, GUN_Y, 0, WEAPON.speed, BULLET_GRAV), '24u is reachable');
  assert.equal(solveLaunch(0, GUN_Y, 0, 0, GUN_Y + 10, 0, 26, BULLET_GRAV), null, 'vertical-only is degenerate');
  assert.equal(solveLaunch(0, 1, 0, 10, 1, 0, 0, 25), null, 'zero speed');
  assert.equal(solveLaunch(0, 1, 0, 10, 1, 0, 26, 0), null, 'zero gravity');
});

// 5. GAME TUNING: the mortar feel is real at combat ranges — every ring-scale distance solves,
// and a mid-range shot visibly rises (apex above the muzzle) instead of skimming flat.
test('ring-scale combat distances are reachable and visibly arced', () => {
  const muzzleY = GUN_Y;
  for (const dist of [8, 14, 20, 24]) {
    const sol = solveLaunch(0, muzzleY, 0, dist, 0, 0, WEAPON.speed, BULLET_GRAV);
    assert.ok(sol, `${dist}u reachable at weapon speed`);
  }
  const mid = solveLaunch(0, muzzleY, 0, 20, 0, 0, WEAPON.speed, BULLET_GRAV);
  const apex = apexHeight(muzzleY, mid.vy, BULLET_GRAV);
  assert.ok(apex - muzzleY > 1.0, `20u shot arcs >1u above the muzzle (got ${(apex - muzzleY).toFixed(2)}u)`);
  // downward shots never rise (fired from height: the arc only bends down)
  const down = solveLaunch(0, 6.7, 0, 10, GUN_Y, 0, WEAPON.speed, BULLET_GRAV);
  assert.ok(down.vy < 0, 'deck-to-ground shots launch downward');
  assert.equal(apexHeight(muzzleY, down.vy, BULLET_GRAV), muzzleY);
});

// samplePath shape: endpoints exact, the arc bulges ABOVE the straight chord (a loft, not a dive).
test('samplePath spans [0, tEnd] and bulges above the chord', () => {
  const sol = solveLaunch(0, GUN_Y, 0, 16, 0, 0, WEAPON.speed, BULLET_GRAV);
  const pts = samplePath(0, GUN_Y, 0, sol.vx, sol.vy, sol.vz, BULLET_GRAV, sol.t, 9);
  assert.equal(pts.length, 9);
  assert.ok(Math.abs(pts[0][1] - GUN_Y) < EPS, 'first point is the muzzle');
  assert.ok(Math.abs(pts[8][0] - 16) < EPS, 'last point is the aim point');
  const midY = pts[4][1];
  const chordY = GUN_Y + (0 - GUN_Y) * 0.5; // straight line midpoint height
  assert.ok(midY > chordY + 0.5, `arc midpoint (${midY.toFixed(2)}) bulges above the chord (${chordY})`);
});