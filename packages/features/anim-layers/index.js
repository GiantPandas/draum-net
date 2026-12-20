// Animation layering for rigged avatars — the base/overlay channel split, lifted from rounds3d
// (REQ-012; the proven in-game pass was REQ-011 `8afd8e4`). Pure math, no three import: the unit
// lane gates it browser-free (tests/anim-layers.test.mjs), the same discipline as clip_normalize.
//
// The old rigged_avatar state machine was one channel: a one-shot (shoot/reload/hit) replaced
// `_state` and `_holdUntil` blocked the base resolver, so any one-shot that interrupted
// locomotion stopped the leg cycle entirely — the "legs freeze / slide" mechanism of REQ-011 —
// and the jog rate ramp was keyed to `_state === 'jog_fwd_loop_fit'`, so it died with it.
//
// This module splits the avatar in two channels, mirroring the blend tree of the FIRST
// Wizards_Of_Bass_Mountain (the origin of this very clip library): the base channel always
// resolves locomotion and keeps playing at weight 1 — one-shots never replace it — and the
// overlay channel plays one-shots on top with a weight envelope. Godot made one-shots safe
// mid-run with bone filters (on_shooting & co. filtered to head/spine/arms: "legs keep running
// underneath"); three's mixer has no bone filter, so the web equivalent is TRACK filtering:
// strip the lower-body tracks from the overlay clips at build time, and the legs pass through
// from the base untouched at any overlay weight. Verified against three r187's
// PropertyMixer.accumulate/apply: a track only one action animates accumulates at that action's
// weight (the base's weight 1 → pure base); shared tracks blend as the weighted average
// Σwᵢvᵢ/Σwᵢ, and cumulative weight ≥ 1 never pulls toward the bind pose.
//
// With base weight 1 and overlay weight w, a shared (upper-body) track resolves to
// (base + w·overlay)/(1+w) — the Godot-style filtered blend amount is a = w/(1+w), so the
// envelope peaks at w = a/(1−a) (OVERLAY_PEAK_WEIGHT ≈ 5.67 at a = 0.85: the one-shot reads as
// the pose with a whisper of locomotion underneath — a full cut-out looks stiff, 50/50 weak).
//
// Not an attach function (like coords/sounds/interp): this is a pure capability library the game's
// rig adapter wires into its mixer — games import only what they use.

/** Bones whose tracks must not ride the overlay channel: everything at or below the waist.
 *  Track names are `<bone>.<property>` (verified against spacechad.clips.js); bone names in this
 *  library never contain a dot, so the last dot splits bone from property. */
const LOWER_BODY_BONES = new Set([
  'root', 'pelvis', 'spine_01',
  'thigh_l', 'thigh_r', 'calf_l', 'calf_r',
  'foot_l', 'foot_r', 'ball_l', 'ball_r', 'ball_leaf_l', 'ball_leaf_r',
]);

/** Is this track lower-body? (stripped from overlay clips; the base channel keeps everything) */
export function isLowerBodyTrack(name) {
  const dot = name.lastIndexOf('.');
  return LOWER_BODY_BONES.has(dot < 0 ? name : name.slice(0, dot));
}

/** Pure track-list filter -> the above-waist subset. Never mutates the input. Works on decoded
 *  track records AND THREE.KeyframeTrack instances (both carry `.name`). */
export function upperBodyTrackList(tracks) {
  return tracks.filter((t) => !isLowerBodyTrack(t.name));
}

/** Pure track-list filter -> everything EXCEPT the named bones' tracks. Composes after
 *  upperBodyTrackList when a game's overlay policy has to shed more than the waist line: the
 *  waist filter keeps the spine, but a torso twist baked into a one-shot reads as "turning
 *  sideways off the aim" whenever the body's facing yaw tracks the target (rounds3d gun
 *  overlays, BUG-020). Never mutates the input; same track-shape contract as above. */
export function withoutBoneTracks(tracks, boneNames) {
  const drop = boneNames instanceof Set ? boneNames : new Set(boneNames);
  return tracks.filter((t) => {
    const dot = t.name.lastIndexOf('.');
    return !drop.has(dot < 0 ? t.name : t.name.slice(0, dot));
  });
}

/** Godot-style filtered blend amount at overlay peak (see the header math). */
export const OVERLAY_BLEND = 0.85;

/** three's normalized weighted average ↔ Godot blend amount: w = a/(1−a). */
export function blendWeight(a) {
  return a / (1 - a);
}

/** The peak overlay action weight for OVERLAY_BLEND. */
export const OVERLAY_PEAK_WEIGHT = blendWeight(OVERLAY_BLEND);

/** Per-clip overlay fade windows [fade-in, fade-out] in seconds — the adapter reads these so
 *  the unit lane can gate the envelope with the real values. Every overlay clip is long enough
 *  that fade-in + fade-out leaves a plateau (gated in tests/anim-layers.test.mjs). */
export const OVERLAY_FADE = {
  pistol_shoot_fit: [0.05, 0.08],
  pistol_reload_fit: [0.08, 0.12],
  hit_chest_fit: [0.04, 0.06],
};

/** One-shot weight envelope over a clip's lifetime [0, dur): 0 → peak over fadeIn, plateau,
 *  peak → 0 over the last fadeOut. Returns 0 outside [0, dur) — an expired one-shot contributes
 *  nothing and the caller stops the action; the envelope owns the lifecycle, so there is no
 *  _holdUntil-style stranding to clear. */
export function overlayWeight(t, dur, fadeIn, fadeOut, peak = OVERLAY_PEAK_WEIGHT) {
  if (!(dur > 0) || t < 0 || t >= dur) return 0;
  const up = fadeIn > 0 ? Math.min(1, t / fadeIn) : 1;
  const down = fadeOut > 0 ? Math.min(1, (dur - t) / fadeOut) : 1;
  return peak * Math.min(up, down);
}

/** Overlay channel: the pure lifecycle of one-shots layered over the base channel.
 *  Cancel-on-trigger: a new trigger replaces the current slot (the adapter crossfades the old
 *  action out); expiry makes sample() return null exactly once and clear — the base channel
 *  never blocks on an overlay and nothing strands. */
export class OverlayChannel {
  constructor() {
    /** @type {{ name: string, t0: number, dur: number, fadeIn: number, fadeOut: number } | null} */
    this.current = null;
  }

  /** Trigger a one-shot at time `t`; returns the new slot, replacing whatever was active. */
  trigger(name, t, { dur, fadeIn = 0.06, fadeOut = 0.1 } = {}) {
    this.current = { name, t0: t, dur, fadeIn, fadeOut };
    return this.current;
  }

  /** Clear without sampling (death/respawn: the base channel takes the body over fully). */
  clear() {
    this.current = null;
  }

  /** Envelope sample at time `t`: null when idle or expired (expiry clears — self-terminating),
   *  otherwise the overlay action's weight. */
  sample(t) {
    const c = this.current;
    if (!c) return null;
    const e = t - c.t0;
    if (e < 0 || e >= c.dur) {
      this.current = null;
      return null;
    }
    return overlayWeight(e, c.dur, c.fadeIn, c.fadeOut);
  }
}

/** Directional locomotion gaits. The resolver picks the cycle FAMILY from `gait` — derived by the
 *  avatar from its smoothed world move direction against the facing yaw (the character faces the
 *  aim, so strafing / backpedalling is the norm, not the exception). The game-side alias table maps
 *  each state onto its rig's bank clip; 'fwd' is the default and the fallback for any unknown gait,
 *  so a bank without the directional clips degrades to the forward jog exactly as before. */
export const LOCOMOTION_GAIT = {
  fwd: 'jog_fwd_loop_fit',
  back: 'jog_back_loop_fit',
  strafe_l: 'jog_strafe_l_loop_fit',
  strafe_r: 'jog_strafe_r_loop_fit',
};

/** The base resolver, extracted pure: locomotion flags ONLY — the overlay channel is
 *  structurally invisible to it, and that separation is the no-leg-freeze property. Order
 *  matters: dance/block own the body, then air (jump_start window → jump_loop), then jog
 *  (directional via `gait`), then talking, then the armed idle. */
export function resolveBaseState({
  dance, block, air, airEntryT, takeoffWin, walking, gait = 'fwd', mouth, talking = 0.08,
}) {
  if (dance) return 'dance_loop_fit';
  if (block) return 'idle_shield_loop_fit';
  if (air) return airEntryT < takeoffWin ? 'jump_start_fit' : 'jump_loop_fit';
  if (walking) return LOCOMOTION_GAIT[gait] ?? LOCOMOTION_GAIT.fwd;
  if (mouth > talking) return 'idle_talking_loop_fit';
  return 'pistol_idle_loop_fit'; // armed idle — this arena always holds a weapon
}

/** Gait from a smoothed world move direction against the facing yaw — pure + unit-gated, because
 *  the sign convention is the easy thing to get wrong (a flipped right vector = moonwalking).
 *  Convention (three.js right-handed, Y-up): facing = [sin yaw, cos yaw], right = [cos yaw, -sin
 *  yaw]. `mdirX/Z` is the avatar's smoothed horizontal move direction; `walking` gates it (idle
 *  resets to forward); a direction below the deadband (`ml <= 0.2`) holds `prev` so a decel never
 *  flickers the cycle. Bands: |rel| < 50° forward, > 130° back, else strafe (sign of right).
 *  @returns {'fwd'|'back'|'strafe_l'|'strafe_r'} */
export function gaitFromMoveDir(mdirX, mdirZ, yaw, walking, prev = 'fwd') {
  if (!walking) return 'fwd';
  const ml = Math.hypot(mdirX, mdirZ);
  if (!(ml > 0.2)) return prev; // weak direction: hold the last gait
  const sy = Math.sin(yaw), cy = Math.cos(yaw);
  const fwd = (mdirX / ml) * sy + (mdirZ / ml) * cy; // dot(move, facing)
  const rgt = (mdirX / ml) * cy - (mdirZ / ml) * sy; // dot(move, right)
  const deg = Math.atan2(rgt, fwd) * (180 / Math.PI); // 0 fwd · +90 right · 180 back · -90 left
  const a = Math.abs(deg);
  return a < 50 ? 'fwd' : a > 130 ? 'back' : rgt > 0 ? 'strafe_r' : 'strafe_l';
}

/** Should a held BASE one-shot hand back to the resolver instead of holding?
 *
 *  The landing crouch (`jump_land_fit`, 1.27s) is full-body — it needs the legs, so it can't
 *  ride the overlay channel. But holding the base for the clip's FULL duration is the exact
 *  leg-freeze the REQ-011 overlay refactor removed for shoot/reload/hit: the player lands and
 *  keeps running while the crouch pose slides across the ground for over a second (playtest:
 *  "I slide around on the ground 'landing' until I can count to three before I run").
 *
 *  Contract: the landing crouch is an IMPACT BEAT, not a freeze. While the avatar is MOVING,
 *  hand back to the resolver after `impactWin` seconds — the legs resume the jog within a few
 *  frames of touchdown. A landing that comes to a STOP still plays the full crouch (that's a
 *  landing flourish, not a slide). Evaluated every frame, so starting to move mid-crouch also
 *  releases the hold. Only the landing one-shot hands back early; any other base one-shot (and
 *  a stationary landing) holds exactly as before.
 *
 *  Pure decision (no mixer/three) so the unit lane can gate it browser-free.
 *
 *  @param {string}  state      the base state currently held (a one-shot clip name)
 *  @param {boolean} walking    whether the avatar is moving (locomotion speed over threshold)
 *  @param {number}  tSinceLand seconds since the one-shot started (>= 0)
 *  @param {number}  impactWin  impact-beat window (s) before a MOVING landing hands back
 *  @returns {boolean} true → the resolver takes over; false → keep holding the one-shot
 */
export function landHandoff(state, walking, tSinceLand, impactWin) {
  if (state !== 'jump_land_fit') return false; // only the landing one-shot hands back early
  if (!walking) return false; // a stop-landing plays its crouch out
  return tSinceLand >= impactWin; // moving: hand back once the impact beat has played
}