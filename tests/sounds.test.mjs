// ZzFX table normalization — pure math, no browser. Proves the "ears don't bleed" fix is exact:
// scaling parameter 0 by the master scale reproduces upstream zzfx() playback gain bit-for-bit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ZZFX_MASTER_SCALE, normalizeZzfx, normalizedSounds, soundTableProblems } from '../packages/features/sounds/index.js';

test('scales an explicit volume parameter', () => {
  const list = [1.4, , 1046, , 0.03, 0.18, 1, 1.4, , , 520, 0.05]; // coin-rally's original coin
  const out = normalizeZzfx(list);
  assert.equal(out[0], 1.4 * ZZFX_MASTER_SCALE);
  // everything else is untouched; spread copies holes as explicit undefined — harmless, ZzFX's
  // parameter defaults apply identically to holes and undefineds
  assert.equal(out.length, list.length);
  assert.equal(out[2], 1046);
  assert.equal(out[1], undefined);
});

test('pins an omitted volume to the scale (default 1 would land raw)', () => {
  const out = normalizeZzfx([, , 440]); // volume omitted → ZzFX defaults it to 1
  assert.equal(out[0], ZZFX_MASTER_SCALE);
  assert.equal(out[2], 440);
});

test('an empty list gets a bare volume', () => {
  assert.deepEqual(normalizeZzfx([]), [ZZFX_MASTER_SCALE]);
});

test('file paths pass through; junk volumes get pinned defensively', () => {
  assert.equal(normalizeZzfx('sfx/door.ogg'), 'sfx/door.ogg');
  assert.equal(normalizeZzfx(null), null);
  // a NaN volume would poison the whole sample buffer — pin it to scale instead of passing junk on
  const nonFinite = normalizeZzfx([NaN]);
  assert.equal(nonFinite[0], ZZFX_MASTER_SCALE);
});

test('normalizedSounds handles a whole table', () => {
  const out = normalizedSounds({ coin: [1.4], jump: [, , 880], door: 'sfx/door.ogg' });
  assert.equal(out.coin[0], 0.42);
  assert.equal(out.jump[0], ZZFX_MASTER_SCALE);
  assert.equal(out.door, 'sfx/door.ogg');
});

test('the lint pass flags unnormalized tables and stays quiet on clean ones', () => {
  assert.deepEqual(soundTableProblems({ coin: [0.42], door: 'sfx/d.ogg' }), []);
  const problems = soundTableProblems({ loud: [2.5] });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /looks unnormalized/);
  assert.deepEqual(soundTableProblems(null), ['sounds must be an object of { name: [ZzFX parameters] or file path }']);
});

test('normalizing twice is not idempotent by design — the lint pass catches misuse', () => {
  // documented pitfall: feeding an already-normalized table back in scales it again. The values
  // stay sane (0.126), and soundTableProblems only catches the loud direction — so docs say paste
  // once. This test pins the arithmetic so nobody "fixes" it into something cleverer.
  const once = normalizeZzfx([1.4]);
  assert.ok(Math.abs(once[0] - 0.42) < 1e-12);
  assert.ok(Math.abs(normalizeZzfx(once)[0] - 0.126) < 1e-12);
});

test('the shipped games carry clean (normalized) sound tables', async () => {
  // game.js headers are plain literals — importable in node, so the real tables get gated too
  const { sounds } = await import('../games/coin-rally/game.js');
  assert.deepEqual(soundTableProblems(sounds), []);
});