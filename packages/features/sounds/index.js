// Sounds plugin — normalization for ZzFX parameter tables. Pure math, no browser imports: fully
// unit-tested (tests/sounds.test.mjs).
//
// The problem (rounds3d's "ears don't bleed" report): upstream ZzFX applies its 0.3 master scale
// as PLAYBACK GAIN (ZZFX.playSamples → gainNode.gain = volume * scale), but the draum engine builds
// samples directly (audio.ts: ZZFX.buildSamples(...def) into an AudioBuffer) and plays them at gain
// 1 — so a table designed with ZzFX's own conventions lands ~3.3x too loud and clips.
//
// The fix is exact, not approximate: buildSamples multiplies the whole envelope by parameter 0
// (`b[i++] = s * volume`), so scaling parameter 0 by 0.3 produces bit-for-bit what zzfx() playback
// would have produced. File-path entries ('sfx/door.ogg') pass through untouched.
//
// Usage — an authoring helper; the sounds table is a static game.js literal, so run your table
// through this and paste the result in (tools read the literal without running it):
//
//   import { normalizedSounds } from './vendor/features/sounds/index.js';
//   const table = normalizedSounds({ coin: [1.4, , 1046, , 0.03, 0.18, 1, 1.4, , , 520, 0.05] });
//   // → { coin: [0.42, , 1046, ...] } — paste that into game.js

export const ZZFX_MASTER_SCALE = 0.3; // the scale upstream zzfx() applies as playback gain

/** Scale one ZzFX parameter list's volume (index 0). Holes and file strings are preserved. */
export function normalizeZzfx(list, scale = ZZFX_MASTER_SCALE) {
  if (!Array.isArray(list)) return list; // 'sfx/door.ogg' or anything else: untouched
  const out = [...list];
  const v = out[0];
  if (typeof v === 'number' && Number.isFinite(v)) out[0] = v * scale;
  else if (out.length > 0) out[0] = scale; // volume omitted → default 1 would land raw: pin it
  else out.push(scale); // empty list: a bare volume is the only sane content
  return out;
}

/** A whole { name: [params] | 'file' } table, normalized. Non-array/non-string values pass through. */
export function normalizedSounds(table, { scale = ZZFX_MASTER_SCALE } = {}) {
  if (!table || typeof table !== 'object') return table;
  const out = {};
  for (const [name, def] of Object.entries(table)) out[name] = normalizeZzfx(def, scale);
  return out;
}

/**
 * Lint pass for tables: names whose ZzFX volume parameter exceeds `warnAbove` are almost certainly
 * unnormalized (post-normalization peaks live under ~0.9). Returns problem strings; empty = clean.
 * Wire it into a check script or a test — cheap insurance against the clipping session.
 */
export function soundTableProblems(table, warnAbove = 1) {
  const problems = [];
  if (!table || typeof table !== 'object') return ['sounds must be an object of { name: [ZzFX parameters] or file path }'];
  for (const [name, def] of Object.entries(table)) {
    if (typeof def === 'string' || def == null) continue;
    if (!Array.isArray(def)) { problems.push(`sounds.${name}: ZzFX parameter list or file path`); continue; }
    const v = def[0];
    if (typeof v === 'number' && Number.isFinite(v) && v > warnAbove) {
      problems.push(`sounds.${name}: volume ${v} > ${warnAbove} — looks unnormalized (run normalizedSounds, scale ${ZZFX_MASTER_SCALE})`);
    }
  }
  return problems;
}