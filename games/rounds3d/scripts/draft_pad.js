/** Gamepad navigation for the card draft overlay (REQ-003) — pure edge detection, no DOM/engine:
 *  unit-gated in tests/draft-pad.test.mjs. rounds_game.js polls navigator.getGamepads() while the
 *  overlay is open and feeds normalized samples here; this module decides what changed.
 *
 *  No held-repeat spam (the ticket's word): a direction fires ONE cycle step when it first crosses
 *  the stick threshold or a d-pad button goes down, and must release past the hysteresis floor
 *  before it can step again — a stick wobbling around the threshold cannot machine-gun the
 *  selection. Confirm (A, button 0) is a rising edge only: holding it never re-fires a pick. */

export const PAD_STICK_THRESHOLD = 0.5; // stick beyond this = one cycle step
export const PAD_STICK_RELEASE = 0.25;  // must drop below this to re-arm (hysteresis)

/**
 * @param {{dir: number, a: boolean}} prev the previous call's returned `state`
 * @param {{x?: number, left?: boolean, right?: boolean, a?: boolean}} now normalized pad sample
 *        (x = left stick axis; d-pad left/right; a = button 0)
 * @returns {{step: -1|0|1, confirm: boolean, state: {dir: number, a: boolean}}}
 *          `step` moves the selection (wrap is the caller's), `confirm` clicks it
 */
export function padDraftStep(prev, now) {
  const x = Number.isFinite(now?.x) ? now.x : 0;
  const lp = !!now?.left;
  const rp = !!now?.right;
  let dir = 0;
  if (lp && rp) dir = 0; // both d-pad sides at once = cancel, not a step
  else if (lp) dir = -1;
  else if (rp) dir = 1;
  else if (x > PAD_STICK_THRESHOLD) dir = 1;
  else if (x < -PAD_STICK_THRESHOLD) dir = -1;
  else if (prev.dir !== 0 && Math.abs(x) >= PAD_STICK_RELEASE) dir = prev.dir; // hold zone: no re-step
  const step = dir !== 0 && dir !== prev.dir ? dir : 0;
  const a = !!now?.a;
  const confirm = a && !prev.a;
  return { step, confirm, state: { dir, a } };
}