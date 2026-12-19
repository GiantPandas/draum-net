// Play-in-place normalization for the shared clip library (BUG-005).
//
// Every clip in assets/spacechad.clips.js carries a `root.position` track, and the locomotion
// clips bake real root motion into it: jog_fwd_loop_fit translates the root bone 0 -> 5.086u
// straight forward over its 0.933s cycle. The sim moves the actor's origin from the authoritative
// position and the mixer then stacks the clip's root translation on top of it, so the visible body
// runs away from its collision position (the noodle, being procedural, never had this problem).
//
// The fix is the classic play-in-place pass: flatten every root.position track to its first
// keyframe so the root bone holds its authored rest offset and ONLY the skeleton animates.
// root.quaternion is NOT touched — it is a constant -90° X axis conversion (UE Z-up -> three
// Y-up) identical in all 84 clips; dropping it would lay every rig on its side.
//
// This module is deliberately pure (no three import) so the unit lane can gate it: the browser
// adapter in rigged_avatar.js feeds it the decoded tracks and rebuilds VectorKeyframeTracks.

/** The clip-native stride speed of jog_fwd_loop_fit, measured from the asset: 5.086u of root
 *  travel over a 0.9333s cycle. A timeScale of 1.0 makes the legs cycle at this ground speed;
 *  matching the actor's real speed to it is what stops the foot-skate once root motion is gone. */
export const JOG_NATIVE_SPEED = 5.449;
const JOG_RATE_MIN = 0.45; // the old ramp's floor — slow shuffles still read as a walk
const JOG_RATE_MAX = 1.65; // ceiling: faster leg cycles read as strobing, not sprinting

/** Is this track the play-in-place offender? (Only root translation drifts; quaternions/scales
 *  in this library are constants — see the module header.) */
export function isRootPositionTrack(name) {
  return name === 'root.position';
}

/** Pure flatten: constant-fill `values` (any array-like) with the first keyframe's xyz.
 *  Returns a new array; never mutates the input. */
export function flattenToFirstKey(values) {
  const out = new Array(values.length);
  for (let i = 0; i < out.length; i += 3) {
    out[i] = values[0];
    out[i + 1] = values[1];
    out[i + 2] = values[2];
  }
  return out;
}

/** Pure track-list normalization: [{name, times, values}] -> [{name, times, values}].
 *  root.position tracks are flattened in place; every other track is passed through by
 *  reference. `times` arrays are never rewritten. */
export function normalizeTrackList(tracks) {
  return tracks.map((t) =>
    isRootPositionTrack(t.name) ? { ...t, values: flattenToFirstKey(t.values) } : t,
  );
}

/** Max XZ excursion of a root.position track's values (the BUG-005 metric): how far the root
 *  bone translates from its extremes over the clip. 0 == play-in-place. */
export function rootExcursion(values) {
  let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  for (let i = 0; i < values.length; i += 3) {
    if (values[i] < minx) minx = values[i];
    if (values[i] > maxx) maxx = values[i];
    if (values[i + 2] < minz) minz = values[i + 2];
    if (values[i + 2] > maxz) maxz = values[i + 2];
  }
  return Math.max(maxx - minx, maxz - minz);
}

/** Jog timeScale that matches the actor's ground speed to the clip's stride: at SPEED 8 the
 *  legs cycle at 8/5.449 ≈ 1.47x, so a footfall lands where the body actually is. Clamped to
 *  the old ramp's [0.45, 1.65] window (extreme speed cards may skate slightly at the ceiling —
 *  deliberate: fast leg cycles read as strobing). */
export function jogTimeScale(speed) {
  if (!Number.isFinite(speed) || speed <= 0) return JOG_RATE_MIN;
  return Math.max(JOG_RATE_MIN, Math.min(JOG_RATE_MAX, speed / JOG_NATIVE_SPEED));
}

// --- BUG-014: rig-scale families -------------------------------------------
// The roster's rigs do NOT all share one bone-space scale: the five original rigs
// (spacechad/raver/beefytommy/coolduck/kite) are ~1.8m meshes; Austrim0's ActionForge
// bring-along is ~0.95m. Clip position tracks are authored in their SOURCE rig's units —
// the gun socket `ik_hand_gun` sits at y≈1.4 in SpaceChad-scale clips but y≈0.7 in
// ActionForge-scale ones — so a clip played on a rig of a different scale parks the gun
// above the head (SC clip on Austrim0) or at the waist (AF clip on the 1.8m rigs).
// These constants are the two source rigs' rest heights; rigged_avatar.js rescales a
// clip's position tracks by (own rig height / source rig height) before the mixer sees
// them. Pinned against the actual GLB mesh heights in tests/rig-scale.test.mjs.
export const SC_LIB_HEIGHT = 1.8;  // rest height of the rig spacechad.clips.js was fit to
export const AF_LIB_HEIGHT = 0.95; // rest height of the rig austrim0.clips.js was fit to

/** Is this a position (translation) track? Only those carry rig-scale units; quaternion and
 *  scale tracks are unit-free and are never rescaled. */
export function isPositionTrack(name) {
  return name.endsWith('.position');
}

/** Pure rescale: multiply every element of `values` by `f`. Returns a new array; never mutates. */
export function scaleValues(values, f) {
  const out = new Array(values.length);
  for (let i = 0; i < out.length; i++) out[i] = values[i] * f;
  return out;
}

/** Factor mapping a clip authored at source rig height `srcH` into a rig of rest height
 *  `rigH`. 1.0 == same scale family (pass-through). Degenerate inputs fall back to 1.0. */
export function rescaleFactor(rigH, srcH) {
  if (!Number.isFinite(rigH) || !Number.isFinite(srcH) || srcH <= 0) return 1;
  return rigH / srcH;
}