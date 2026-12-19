// Shared movement step (REQ-010) — the authority's per-tick integration extracted pure, so the
// acting client can predict its OWN actor from its own inputs with the exact same math (invariant
// 1 stays intact: this is a local guess; the authority remains the only truth and corrects it).
//
// Before REQ-010 every action paid a full round trip: the client sent inputs, the authority
// integrated, snapshots came back, clients lerped toward them — movement read as "sliding" and
// shots as laggy on slow links. Now the client integrates its own body locally at render rate
// and reconciles against the authority (see reconcileAction below): blend the small errors over
// ~100 ms, snap the big ones (teleports, respawns, knockback storms), and DEFER while the
// authority is more than a few inputs behind (correcting against stale truth rubber-bands the
// body backwards — the input-fold note on the ticket is why `is` rides the snapshot rows).
//
// This module is the FIDELITY contract: stepMovement is the authority's integration, line for
// line (tests/movement.test.mjs runs a verbatim copy of the pre-extraction code against it over
// a 240-step randomized sequence and demands identical state). World functions come from the
// live level module (node-safe: level.js is pure data + math), so prediction and authority see
// the same pillars, decks and pads — the client tab mirrors the arena from the snapshot `lv`
// scalar and calls setActiveLevel identically.
import { GRAV, JUMP_V, PLAYER_R, KILL_Y, PAD_V, PAD_CD, resolveSolids, snapGround, padAt } from './level.js';

/**
 * One movement step, mutating `s` in place. This is EXACTLY the authority's per-tick integration
 * (pre-REQ-010 rounds_game.js member loop), so a predicted body and the authoritative body evolve
 * identically given the same inputs.
 *
 * @param {object} s  movement state, mutated: { x, y, z, vy, kb:[kx,kz], floorY, padCd, prevJump }
 * @param {object} input  { move:[mx,mz] (world-space, authority-normalized), jump:boolean }
 * @param {number} dt  seconds (the caller's frame/tick dt — authority and prediction both use it)
 * @param {object} env  { sp (units/s: SPEED × speedMul × low-HP factor), gravMul, jumpMul,
 *                        round (phase === 'round' — jump gating), now (sim seconds — pad cooldown),
 *                        padCdGate? }
 * @returns {{ killed: boolean, deckHop: boolean, padFired: boolean }} side-effect flags the
 *   authority turns into diag/sound/broadcast (kill, landing counter, pad FX). Prediction ignores
 *   them: it never kills, and the authority's pad broadcast is the only sound source.
 */
export function stepMovement(s, input, dt, env) {
  const out = { killed: false, deckHop: false, padFired: false };
  const mv = input.move ?? [0, 0];
  // horizontal: movement + knockback, then solid-box push-out (pillars AND deck sides —
  // BUG-007; rising players pass through, grounded/falling ones are walls). s.y/s.vy are the
  // PRE-vertical-update values: that one-way side contract is what resolveSolids pins.
  let nx = s.x + (mv[0] * env.sp + s.kb[0]) * dt;
  let nz = s.z + (mv[1] * env.sp + s.kb[1]) * dt;
  const decay = Math.max(0, 1 - 5 * dt);
  s.kb[0] *= decay;
  s.kb[1] *= decay;
  [nx, nz] = resolveSolids(nx, nz, PLAYER_R, s.y, s.vy);
  s.x = nx;
  s.z = nz;

  // vertical: gravity always; the ground is height-aware (island plane or deck top, one-way).
  const prevY = s.y;
  s.vy += GRAV * env.gravMul * dt;
  s.y += s.vy * dt;
  const g = snapGround(s.x, s.z, prevY, s.y);
  if (g !== null) {
    if (g > 0 && s.vy < 0 && prevY > g + 1e-3) out.deckHop = true; // landed on a deck from above
    s.y = g;
    s.vy = 0;
    s.floorY = g; // the surface we're standing on; -999 while airborne (jump/pad grounding reads this)
  } else {
    s.floorY = -999;
  }

  // ring-out: the authority kills and skips the rest of the tick; prediction never kills — the
  // next snapshot row (alive=false) ends the prediction, so the fall simply stops being simulated.
  if (s.y < KILL_Y) {
    out.killed = true;
    return out;
  }

  // launch pad: a grounded player standing on one fires straight up (per-player cooldown stops
  // the standing-bounce loop). Side effects (sound, broadcast, diag) stay authority-side — the
  // step only changes the state, so prediction gets the launch feel for free.
  if (s.floorY > -900 && env.now >= (s.padCd ?? 0)) {
    const p = padAt(s.x, s.z, s.y);
    if (p) {
      s.vy = p.v ?? PAD_V;
      s.floorY = -999;
      s.padCd = env.now + PAD_CD;
      out.padFired = true;
    }
  }

  // jump on the rising edge, grounded only (any surface counts — decks included), round phase only
  if (input.jump && !s.prevJump && s.floorY > -900 && env.round) {
    s.vy = JUMP_V * env.jumpMul;
  }
  s.prevJump = !!input.jump;
  return out;
}

// ---- reconciliation (REQ-010 sketch item 3) --------------------------------------------------------------

/** Position error beyond this = teleport-class desync (respawn, pad storm, knockback chain): snap. */
export const PRED_SNAP_ERR = 1.5;
/** Blend window: small errors converge over ~100 ms (the ticket's "~100 ms" sketch). */
export const PRED_RECON_T = 0.1;
/** The authority more than this many inputs behind (snapshot `is` vs last sent seq): its truth is
 *  stale relative to what prediction has already consumed — defer, don't rubber-band backwards. */
export const PRED_DEFER_GAP = 3;

/**
 * Pure reconciliation decision for one snapshot row of the predicted player.
 * @param {object} r { errXZ, errY (predicted vs authoritative), gap (lastSentSeq - rowIs;
 *                     inputs the authority has not applied yet), snapped (hard-path row: first
 *                     sight / respawn / fresh reveal — prediction must re-seed, not blend) }
 * @returns {'snap'|'blend'|'defer'}
 */
export function reconcileAction({ errXZ, errY, gap, snapped }) {
  if (snapped) return 'snap';
  if (errXZ > PRED_SNAP_ERR || errY > PRED_SNAP_ERR) return 'snap';
  if (gap > PRED_DEFER_GAP) return 'defer';
  return 'blend';
}

/**
 * BUG-011 measurement split: which error bucket one reconciliation belongs to.
 * While the authority's truth is stale (gap beyond the defer threshold), divergence between
 * prediction and snapshot rows is the AUTHORITY's input-application lag, not prediction
 * fidelity — book those errors separately so the gated fidelity bound (errMax) measures
 * prediction against fresh truth only. The edge is PRED_DEFER_GAP itself, so retuning the
 * defer guard moves the measurement split with it (unit-pinned).
 * @param {object} r { gap (lastSentSeq - rowIs; negative when the authority runs ahead) }
 * @returns {'fresh'|'stale'}
 */
export function predErrBucket({ gap }) {
  return gap > PRED_DEFER_GAP ? 'stale' : 'fresh';
}

/**
 * BUG-015: which position source a local cosmetic (the trajectory hint) must draw from.
 * Client tabs render the local player from PREDICTION (`pred`, stepped every frame), which
 * leads the authoritative snapshot mirror (`pstate`) by ~1 RTT; drawing the hint from the
 * mirror made the arc trail the rendered character (P2 playtest: "aim arch + bullet origin
 * lagging behind the character"). The authority has no prediction (pred === null) and always
 * uses its own mirror row. Pure so the unit lane can pin the choice.
 * @param {object|null} pred    predicted movement state (client local player) or null
 * @param {object}      mirror  authoritative member row (pstate) — authority source / fallback
 * @param {boolean}     isLocal whether `mirror` is the predicted local player's row
 * @returns {object} the position source to draw from: `pred` when prediction drives this member
 */
export function hintOrigin(pred, mirror, isLocal) {
  return isLocal && pred ? pred : mirror;
}