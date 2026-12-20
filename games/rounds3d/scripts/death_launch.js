// REQ-023 death launch/fling — pure solver, no three import, unit-gated browser-free (the
// ballistics.js / movement.js / clip_normalize.js discipline).
//
// The authority decides the knock-back vector from the killing blow; the vector rides the additive
// `die` event (invariant 6 — an old peer ignores the unknown fields, so a missing vector degrades to
// the old in-place fall, never a crash) and every tab offsets the dead body's mesh along it for the
// death window. Render-only: this never touches the sim position, hitboxes or round flow — the body
// is already dead and hides after the death clip either way.
//
// Direction source (the ticket's open question, settled): AWAY FROM THE KILLER in XZ. For a bullet
// that is the shooter→victim line; for an explosive round the bullet flew shooter→impact, so the
// same line reads as the blast direction. A fall / poison / sudden death is not a blow and gets no
// launch. A degenerate geometry (self-kill, point-blank detonation, no killer on record) pops
// straight up rather than inventing a sideways to go.

import { LAUNCH_SHOT_V, LAUNCH_SHOT_UP, LAUNCH_BOOM_V, LAUNCH_BOOM_UP } from './level.js';

/**
 * Launch velocity for a death, or null when the cause is not a blow.
 *
 * @param {string} cause  'shot' | 'boom' launch away from the killer; anything else (fall, poison,
 *                        'sudden death', unknown) is not a knock-back and returns null.
 * @param {{x:number,y:number,z:number}|null} victim  the victim's position at the moment of death.
 * @param {{x:number,y:number,z:number}|null} killer  the killer's position, or null (no killer on
 *                        record / self / unknown) — a null killer pops straight up.
 * @returns {[number,number,number]|null}  [vx, vy, vz] launch velocity, or null for no launch.
 */
export function deathLaunch(cause, victim, killer) {
  if (cause !== 'shot' && cause !== 'boom') return null; // fall / poison / sudden death: not a blow
  if (!victim) return null;
  const horiz = cause === 'boom' ? LAUNCH_BOOM_V : LAUNCH_SHOT_V;
  const up = cause === 'boom' ? LAUNCH_BOOM_UP : LAUNCH_SHOT_UP;
  let dx = 0;
  let dz = 0;
  if (killer) {
    dx = victim.x - killer.x;
    dz = victim.z - killer.z;
  }
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return [0, up, 0]; // degenerate (self / point-blank / no killer): pop straight up
  return [(dx / len) * horiz, up, (dz / len) * horiz];
}