// REQ-010 gate: the shared movement step IS the authority's integration, proven two ways —
//   1. FIDELITY: referenceStep below is a VERBATIM copy of the pre-extraction authority member
//      loop (rounds_game.js, REQ-010 era). Both implementations run the same seeded-random
//      input stream over the real ring arena and must produce identical state every step —
//      that is what lets the client predict with the authority's exact math.
//   2. DECISIONS: reconcileAction's snap/blend/defer table (the ticket's sketch item 3).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GRAV, JUMP_V, PLAYER_R, KILL_Y, PAD_V, PAD_CD, SPEED, SPAWNS, PADS, DECKS, ISLAND,
  setActiveLevel, resolveSolids, snapGround, padAt,
} from '../games/rounds3d/scripts/level.js';
import { stepMovement, reconcileAction, predErrBucket, PRED_SNAP_ERR, PRED_DEFER_GAP } from '../games/rounds3d/scripts/movement.js';

setActiveLevel('ring');

/** Verbatim pre-extraction authority integration (side-effect flags kept for comparison; the
 *  authority's diag/sound/broadcast calls are not state and are omitted). */
function referenceStep(m, move, jump, dt, sp, gravMul, jumpMul, round, now) {
  let nx = m.x + (move[0] * sp + m.kb[0]) * dt;
  let nz = m.z + (move[1] * sp + m.kb[1]) * dt;
  const decay = Math.max(0, 1 - 5 * dt);
  m.kb[0] *= decay;
  m.kb[1] *= decay;
  [nx, nz] = resolveSolids(nx, nz, PLAYER_R, m.y, m.vy);
  let deckHop = false;
  m.x = nx;
  m.z = nz;
  const prevY = m.y;
  m.vy += GRAV * gravMul * dt;
  m.y += m.vy * dt;
  const g = snapGround(m.x, m.z, prevY, m.y);
  if (g !== null) {
    if (g > 0 && m.vy < 0 && prevY > g + 1e-3) deckHop = true;
    m.y = g;
    m.vy = 0;
    m.floorY = g;
  } else {
    m.floorY = -999;
  }
  if (m.y < KILL_Y) return { killed: true, deckHop, padFired: false };
  let padFired = false;
  if (m.floorY > -900 && now >= (m.padCd ?? 0)) {
    const p = padAt(m.x, m.z, m.y);
    if (p) {
      m.vy = p.v ?? PAD_V;
      m.floorY = -999;
      m.padCd = now + PAD_CD;
      padFired = true;
    }
  }
  if (jump && !m.prevJump && m.floorY > -900 && round) {
    m.vy = JUMP_V * jumpMul;
  }
  m.prevJump = jump;
  return { killed: false, deckHop, padFired };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const state = (over = {}) => ({
  x: SPAWNS[0][0], y: 0, z: SPAWNS[0][1], vy: 0, kb: [0, 0],
  floorY: 0, padCd: 0, prevJump: false, ...over,
});
const snap = (s) => JSON.stringify([s.x, s.y, s.z, s.vy, s.kb[0], s.kb[1], s.floorY, s.padCd ?? 0, !!s.prevJump]);

test('fidelity: stepMovement === the authority verbatim, 240 randomized steps (normal stats)', () => {
  const rnd = mulberry32(20261218);
  const a = state();
  const b = state();
  let now = 0;
  let jumps = 0;
  let jumpsHeld = false;
  for (let i = 0; i < 240; i++) {
    // variable dt like the engine frame loop; occasional kb impulses like a hit
    const dt = 1 / (30 + Math.floor(rnd() * 90));
    now += dt;
    const move = [rnd() * 2 - 1, rnd() * 2 - 1];
    if (rnd() < 0.04) { a.kb[0] = rnd() * 12 - 6; a.kb[1] = rnd() * 12 - 6; b.kb[0] = a.kb[0]; b.kb[1] = a.kb[1]; }
    // jump: mostly taps, occasional holds (the edge semantics matter)
    if (jumpsHeld) { if (rnd() < 0.3) jumpsHeld = false; }
    else if (rnd() < 0.12) { jumpsHeld = true; jumps++; }
    const jump = jumpsHeld;
    const env = { sp: SPEED, gravMul: 1, jumpMul: 1, round: true, now };
    const ra = referenceStep(a, move, jump, dt, env.sp, env.gravMul, env.jumpMul, env.round, now);
    const rb = stepMovement(b, { move, jump }, dt, env);
    assert.equal(snap(a), snap(b), `state diverged at step ${i}`);
    assert.equal(ra.killed, rb.killed, `killed diverged at step ${i}`);
    assert.equal(ra.deckHop, rb.deckHop, `deckHop diverged at step ${i}`);
    assert.equal(ra.padFired, rb.padFired, `padFired diverged at step ${i}`);
    if (a.y < KILL_Y) { a.x = SPAWNS[0][0]; a.y = 0; a.z = SPAWNS[0][1]; a.vy = 0; a.floorY = 0; b.x = a.x; b.y = 0; b.z = a.z; b.vy = 0; b.floorY = 0; } // respawn both, keep streaming
  }
  assert.ok(jumps > 5, 'the stream actually exercised jumps');
});

test('fidelity: moon-boot variant (gravMul 1.3, jumpMul 1.2, slowed sp), 120 steps', () => {
  const rnd = mulberry32(777);
  const a = state();
  const b = state();
  let now = 0;
  let held = false;
  for (let i = 0; i < 120; i++) {
    const dt = 1 / 60;
    now += dt;
    const move = [rnd() * 2 - 1, rnd() * 2 - 1];
    if (held) { if (rnd() < 0.25) held = false; } else if (rnd() < 0.15) held = true;
    const env = { sp: SPEED * 0.8, gravMul: 1.3, jumpMul: 1.2, round: true, now };
    const ra = referenceStep(a, move, held, dt, env.sp, env.gravMul, env.jumpMul, env.round, now);
    const rb = stepMovement(b, { move, jump: held }, dt, env);
    assert.equal(snap(a), snap(b), `state diverged at step ${i}`);
    assert.equal(ra.killed, rb.killed);
    if (a.y < KILL_Y) { a.x = SPAWNS[0][0]; a.y = 0; a.z = SPAWNS[0][1]; a.vy = 0; a.floorY = 0; b.x = a.x; b.y = 0; b.z = a.z; b.vy = 0; b.floorY = 0; }
  }
});

test('jump: rising edge launches at JUMP_V, the arc lands, holding never re-fires', () => {
  const s = state({ x: 0, z: 6 }); // open ring floor, away from pillars/pads
  const env = { sp: SPEED, gravMul: 1, jumpMul: 1, round: true, now: 0 };
  const dt = 1 / 60;
  stepMovement(s, { move: [0, 0], jump: true }, dt, env);
  assert.ok(Math.abs(s.vy - JUMP_V) < 1e-9, `edge launched at JUMP_V (got ${s.vy})`);
  // fly the arc with the jump HELD the whole way (mid-air re-fire must never happen)
  let airT = 0;
  while (airT < 3 && !(airT > 0.1 && s.floorY >= 0 && s.vy === 0)) {
    airT += dt;
    stepMovement(s, { move: [0, 0], jump: true }, dt, { ...env, now: airT });
  }
  assert.ok(s.floorY >= 0, 'the arc landed on the island');
  assert.equal(s.vy, 0, 'grounded: vy zeroed');
  assert.ok(airT > 0.4, `the arc actually flew (airT=${airT.toFixed(2)}s)`);
  // still holding after landing: prevJump is true now — no second launch
  const vyBefore = s.vy;
  stepMovement(s, { move: [0, 0], jump: true }, dt, { ...env, now: airT + dt });
  assert.equal(s.vy, vyBefore, 'a held jump does not re-fire');
});

test('jump: gated outside the round phase', () => {
  const s = state({ x: 0, z: 6 });
  stepMovement(s, { move: [0, 0], jump: true }, 1 / 60, { sp: SPEED, gravMul: 1, jumpMul: 1, round: false, now: 0 });
  assert.ok(s.vy <= 0, 'no launch when round=false');
});

test('pad: grounded contact launches at PAD_V with a cooldown, side effects are flags only', () => {
  assert.ok(PADS.length > 0, 'the ring has pads to exercise');
  const p = PADS[0];
  const s = state({ x: p.x, y: p.y ?? 0, z: p.z, floorY: p.y ?? 0 });
  const env = { sp: SPEED, gravMul: 1, jumpMul: 1, round: true, now: 0 };
  const r = stepMovement(s, { move: [0, 0], jump: false }, 1 / 60, env);
  assert.ok(r.padFired, 'padFired flag set');
  assert.ok(Math.abs(s.vy - (p.v ?? PAD_V)) < 1e-9, 'launched at the pad velocity');
  assert.equal(s.floorY, -999, 'airborne after the launch');
  assert.ok(s.padCd > 0, 'cooldown armed');
  // standing on it again before the cooldown: no second fire
  s.vy = 0; s.y = p.y ?? 0; s.floorY = p.y ?? 0;
  const r2 = stepMovement(s, { move: [0, 0], jump: false }, 1 / 60, { ...env, now: 0.1 });
  assert.ok(!r2.padFired, 'cooldown blocks the re-fire');
});

test('deck: falling from above a deck top lands on it (deckHop flag)', () => {
  const d = (DECKS ?? []).find((dd) => dd.h > 0);
  assert.ok(d, 'the ring has a raised deck');
  const s = state({ x: (d.x ?? d.cx ?? 0), y: d.h + 0.6, z: (d.z ?? d.cz ?? 0), floorY: -999, vy: -1 });
  let hop = false;
  for (let i = 0; i < 120 && !hop; i++) {
    const r = stepMovement(s, { move: [0, 0], jump: false }, 1 / 60, { sp: SPEED, gravMul: 1, jumpMul: 1, round: true, now: i / 60 });
    hop = r.deckHop;
  }
  assert.ok(hop, 'the deck landing flagged deckHop');
  assert.ok(Math.abs(s.y - d.h) < 1e-6, `landed on the deck top (y=${s.y})`);
});

test('ring-out: below KILL_Y off the island the step reports killed and skips pads/jump', () => {
  // the island plane catches at y<=0 INSIDE the footprint (snapGround); ring-out is the off-island
  // fall, so the test drops the player past the rim
  const s = state({ x: ISLAND.r + 12, z: 0, y: KILL_Y - 0.5, floorY: -999, vy: -5 });
  const r = stepMovement(s, { move: [1, 0], jump: true }, 1 / 60, { sp: SPEED, gravMul: 1, jumpMul: 1, round: true, now: 0 });
  assert.ok(r.killed, 'killed flag set');
  assert.ok(!r.padFired, 'no pad side effect below the kill plane');
});

test('knockback: decays at the authority rate while moving the body', () => {
  const s = state({ x: 0, z: 6, kb: [6, 0] });
  const dt = 1 / 60;
  stepMovement(s, { move: [0, 0], jump: false }, dt, { sp: SPEED, gravMul: 1, jumpMul: 1, round: true, now: 0 });
  assert.ok(Math.abs(s.kb[0] - 6 * Math.max(0, 1 - 5 * dt)) < 1e-9, 'kb decayed');
  assert.ok(s.x > 0, 'kb moved the body');
});

test('reconcileAction: the snap/blend/defer decision table', () => {
  const base = { errXZ: 0.05, errY: 0.02, gap: 0, snapped: false };
  assert.equal(reconcileAction({ ...base, snapped: true }), 'snap', 'hard path always snaps');
  assert.equal(reconcileAction({ ...base, errXZ: PRED_SNAP_ERR + 0.1 }), 'snap', 'big XZ error snaps');
  assert.equal(reconcileAction({ ...base, errY: PRED_SNAP_ERR + 0.1 }), 'snap', 'big Y error snaps');
  assert.equal(reconcileAction({ ...base, errXZ: 99, gap: 99 }), 'snap', 'snap outranks defer');
  assert.equal(reconcileAction({ ...base, gap: PRED_DEFER_GAP + 1 }), 'defer', 'stale authority defers');
  assert.equal(reconcileAction({ ...base, gap: PRED_DEFER_GAP }), 'blend', 'gap at the boundary still blends');
  assert.equal(reconcileAction(base), 'blend', 'small fresh error blends');
});

test('predErrBucket: the measurement splits at the defer threshold — authority lag is not fidelity (BUG-011)', () => {
  // The bucket edge must be the defer guard's own threshold: whatever gap reconcileAction calls
  // stale is exactly the gap whose divergence gets booked as authority lag, not prediction error.
  assert.equal(predErrBucket({ gap: 0 }), 'fresh');
  assert.equal(predErrBucket({ gap: PRED_DEFER_GAP }), 'fresh', 'boundary gap is fresh — the same edge the blend case lives on');
  assert.equal(predErrBucket({ gap: PRED_DEFER_GAP + 1 }), 'stale', 'past the defer threshold: authority-lag bucket');
  assert.equal(predErrBucket({ gap: 99 }), 'stale');
  assert.equal(predErrBucket({ gap: -5 }), 'fresh', 'an authority ahead (is > inSeq) is comparable truth');
});