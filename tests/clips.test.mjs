// BUG-005 gate: the shared clip library must play in place. The asset is decoded here directly
// (META json + base64 DATA, Float32 element-index offsets — no three import, unit lane stays
// browser-free) so the regression is pinned at the data level: the raw library DOES carry root
// motion (the bug), and the normalization pass retires it to exactly zero without touching a
// single non-root track.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  isRootPositionTrack, flattenToFirstKey, normalizeTrackList, rootExcursion,
  jogTimeScale, JOG_NATIVE_SPEED,
} from '../games/rounds3d/scripts/clip_normalize.js';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, '../games/rounds3d/assets/spacechad.clips.js'), 'utf8');
const META = JSON.parse(src.match(/const META = (\[[\s\S]*?\]);\r?\n/)[1]);
const DATA = Buffer.from(src.match(/const DATA = "([^"]+)"/)[1], 'base64');

function rawTrack(t) {
  // META offsets are Float32 ELEMENT indices (spacechad.clips.js does RAW.subarray(t.t, ...));
  // Buffer.readFloatLE wants bytes, so every offset goes through *4.
  const timesArr = new Array(t.tl), valsArr = new Array(t.vl);
  for (let i = 0; i < t.tl; i++) timesArr[i] = DATA.readFloatLE(t.t * 4 + i * 4);
  for (let i = 0; i < t.vl; i++) valsArr[i] = DATA.readFloatLE(t.v * 4 + i * 4);
  return { name: t.name, times: timesArr, values: valsArr };
}

const lib = META.map((c) => ({ name: c.name, tracks: c.tracks.map(rawTrack) }));

test('the raw library reproduces BUG-005: locomotion clips carry baked root motion', () => {
  const jog = lib.find((c) => c.name === 'jog_fwd_loop_fit');
  const rp = jog.tracks.find((t) => isRootPositionTrack(t.name));
  assert.ok(rp, 'jog clip must carry a root.position track (the bug anchor)');
  const exc = rootExcursion(rp.values);
  assert.ok(exc > 4, `jog root excursion should be ~5u of drift, got ${exc}`);
  // and it is monotone forward travel, not a bob: net displacement == excursion
  const net = Math.hypot(rp.values[rp.values.length - 3] - rp.values[0],
                         rp.values[rp.values.length - 1] - rp.values[2]);
  assert.ok(Math.abs(net - exc) < 0.01, 'root motion should be straight-ahead travel');
});

test('normalization flattens every clip to play-in-place (zero root excursion)', () => {
  let checked = 0;
  for (const c of lib) {
    const norm = normalizeTrackList(c.tracks);
    for (const t of norm) {
      if (!isRootPositionTrack(t.name)) continue;
      assert.equal(rootExcursion(t.values), 0, `${c.name}: root.position still drifts`);
      // the authored rest offset survives: every key equals the original first key
      const orig = c.tracks.find((o) => o.name === t.name);
      assert.deepEqual(t.values.slice(0, 3), orig.values.slice(0, 3),
        `${c.name}: rest offset not preserved`);
      checked++;
    }
  }
  assert.equal(checked, lib.length, 'every clip should have had its root.position flattened');
});

test('normalization never touches non-root tracks', () => {
  for (const c of lib) {
    const norm = normalizeTrackList(c.tracks);
    assert.equal(norm.length, c.tracks.length);
    for (let i = 0; i < norm.length; i++) {
      if (isRootPositionTrack(c.tracks[i].name)) continue;
      assert.equal(norm[i], c.tracks[i], `${c.name}: track ${c.tracks[i].name} was rewritten`);
    }
  }
});

test('root quaternion/scale are constant axis-fix tracks and must NOT be normalized away', () => {
  // the -90° X conversion is identical in all 84 clips; a future "normalize the root" pass that
  // drops it would lay every rig on its side — this test is the tripwire.
  for (const c of lib) {
    const q = c.tracks.find((t) => t.name === 'root.quaternion');
    if (!q) continue;
    for (let i = 0; i < q.values.length; i += 4) {
      assert.ok(Math.abs(q.values[i] + 0.7071) < 1e-3 && Math.abs(q.values[i + 3] - 0.7071) < 1e-3,
        `${c.name}: root.quaternion is no longer the constant axis fix`);
    }
    assert.ok(!isRootPositionTrack('root.quaternion') && !isRootPositionTrack('root.scale'));
  }
});

test('flattenToFirstKey is pure and constant-fills xyz triples', () => {
  const input = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const out = flattenToFirstKey(input);
  assert.deepEqual(out, [1, 2, 3, 1, 2, 3, 1, 2, 3]);
  assert.deepEqual(input, [1, 2, 3, 4, 5, 6, 7, 8, 9], 'input must not mutate');
});

test('jog timeScale matches ground speed to the clip stride (foot-skate fix)', () => {
  // at the game's SPEED the cycle rate must equal speed/stride — feet land where the body is
  const SPEED = 8;
  assert.ok(Math.abs(jogTimeScale(SPEED) - SPEED / JOG_NATIVE_SPEED) < 1e-9);
  assert.ok(jogTimeScale(SPEED) > 1.4 && jogTimeScale(SPEED) < 1.5, 'should sit near 1.47x');
  // the old ramp (speed/2.25 clamped) overshot at 1.65 -> 9.0 u/s of leg travel on 8 u/s of ground
  assert.ok(jogTimeScale(SPEED) < 1.65, 'new ramp must not pin at the old overshoot ceiling');
  assert.equal(jogTimeScale(0), 0.45, 'idle floor');
  assert.equal(jogTimeScale(1000), 1.65, 'ceiling holds for absurd speeds');
  assert.equal(jogTimeScale(NaN), 0.45, 'garbage speed degrades to the floor, never NaN');
});

// The ActionForge bring-along set (assets/import/austrim0.clips.js) is the merged bank's
// locomotion/idle/jump source for the whole rigged roster (option B, 2026-12-19). Two data-level
// pins, the same discipline the BUG-005 gate above applies to SpaceChad's library: the clip names
// rigged_avatar's state machine aliases must exist (a typo is a silent no-op state in a live
// match), and every clip must be play-in-place AT EXPORT (fit_inplace) — zero root excursion — so
// a future re-import that bakes root motion back in is caught here, not in a playtest.
const afSrc = readFileSync(join(here, '../games/rounds3d/assets/import/austrim0.clips.js'), 'utf8');
const AF_META = JSON.parse(afSrc.match(/const META = (\[[\s\S]*?\]);\r?\n/)[1]);
const AF_DATA = Buffer.from(afSrc.match(/const DATA = "([^"]+)"/)[1], 'base64');
function afTrack(t) {
  const timesArr = new Array(t.tl), valsArr = new Array(t.vl);
  for (let i = 0; i < t.tl; i++) timesArr[i] = AF_DATA.readFloatLE(t.t * 4 + i * 4);
  for (let i = 0; i < t.vl; i++) valsArr[i] = AF_DATA.readFloatLE(t.v * 4 + i * 4);
  return { name: t.name, times: timesArr, values: valsArr };
}
const afLib = AF_META.map((c) => ({ name: c.name, tracks: c.tracks.map(afTrack) }));

test('the ActionForge set carries the clips the merged bank aliases', () => {
  const names = new Set(afLib.map((c) => c.name));
  for (const n of ['pistol idle_fit', 'pistol run_fit', 'pistol jump_fit_2']) {
    assert.ok(names.has(n), `the merged bank aliases a missing ActionForge clip: ${n}`);
  }
});

test('the ActionForge set is play-in-place at export (fit_inplace: zero root excursion)', () => {
  let checked = 0;
  for (const c of afLib) {
    const rp = c.tracks.find((t) => isRootPositionTrack(t.name));
    if (!rp) continue; // no root track is trivially in place
    const exc = rootExcursion(rp.values);
    assert.ok(exc < 1e-4, `${c.name}: root.position drifts ${exc}u (not play-in-place)`);
    checked++;
  }
  assert.equal(checked, afLib.length, 'every ActionForge clip should carry a flat root.position');
});