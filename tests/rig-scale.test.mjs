// tests/rig-scale.test.mjs — BUG-014 (gun floating above the head) + BUG-015 (aim-arch lag).
//
// BUG-014: the roster spans TWO rig-scale families — the five original ~1.8m rigs and
// Austrim0's ~0.95m ActionForge bring-along. Clip position tracks are authored in their SOURCE
// rig's units (the gun socket `ik_hand_gun` sits at y≈1.4 in SpaceChad-scale clips, y≈0.7 in
// ActionForge-scale ones), so a cross-family clip parks the gun above the head (SC clip on
// Austrim0) or at the waist (AF clip on the 1.8m rigs). Fix: clip_normalize.js carries the two
// source heights + pure rescale helpers; rigged_avatar.js rescales each avatar's view of the
// shared bank by (own rig height / source rig height). This file pins the constants against the
// ACTUAL GLB mesh heights and proves the rescale lands the gun socket back in the hand band.
//
// BUG-015: the trajectory hint must originate from where the character RENDERS. Client tabs draw
// the local player from prediction (leads the authoritative mirror by ~1 RTT); seeding the hint
// from the mirror made the arch trail the character. movement.js `hintOrigin` picks the source;
// pinned here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, openSync, readSync, closeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  SC_LIB_HEIGHT, AF_LIB_HEIGHT, isPositionTrack, scaleValues, rescaleFactor,
} from '../games/rounds3d/scripts/clip_normalize.js';
import { hintOrigin } from '../games/rounds3d/scripts/movement.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = join(ROOT, 'games', 'rounds3d', 'assets');

// --- GLB mesh-height probe (read ONLY the JSON chunk — these GLBs are 20-30 MB) ------------
// height = global Y extent of the bind-pose POSITION accessors (the rig's rest height, the same
// quantity skap divides PLAYER_H by to compute the in-game build scale).
function glbJsonChunk(path) {
  const fd = openSync(path, 'r');
  try {
    const head = Buffer.alloc(20); // 12-byte GLB header + 8-byte first-chunk header
    readSync(fd, head, 0, 20, 0);
    const chunkLen = head.readUInt32LE(12);
    const chunkType = head.readUInt32LE(16);
    assert.equal(chunkType, 0x4e4f534a, `${path}: first chunk is not JSON`);
    const buf = Buffer.alloc(chunkLen);
    readSync(fd, buf, 0, chunkLen, 20);
    return JSON.parse(buf.toString('utf8'));
  } finally { closeSync(fd); }
}
function glbMeshHeight(path) {
  const json = glbJsonChunk(path);
  let lo = Infinity, hi = -Infinity;
  for (const mesh of json.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      const acc = json.accessors?.[prim.attributes?.POSITION];
      if (!acc?.min || !acc.max) continue;
      lo = Math.min(lo, acc.min[1]);
      hi = Math.max(hi, acc.max[1]);
    }
  }
  return Number.isFinite(lo) && Number.isFinite(hi) ? hi - lo : NaN;
}

// --- clips.js META/DATA probe (same base64 layout as clips.test.mjs) ------------------------
function gunTrackY(file, clipName, bone = 'ik_hand_gun') {
  // spacechad.clips.js layout (same as clips.test.mjs): META is an ARRAY of clips, DATA is a
  // base64 Float32 blob, and track offsets t.v/t.tl are ELEMENT indices (multiply by 4 for bytes).
  const src = readFileSync(file, 'utf8');
  const META = JSON.parse(src.match(/const META = (\[[\s\S]*?\]);\r?\n/)[1]);
  const DATA = Buffer.from(src.match(/const DATA = "([^"]+)"/)[1], 'base64');
  const clip = META.find((c) => c.name === clipName);
  if (!clip) return null;
  const track = clip.tracks.find((t) => t.name === `${bone}.position`);
  if (!track) return null;
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < track.vl; i += 3) { // the y component of every position keyframe
    const y = DATA.readFloatLE(track.v * 4 + i * 4);
    lo = Math.min(lo, y); hi = Math.max(hi, y);
  }
  return { lo, hi };
}

// ============================================================================================
test('BUG-014: SC_LIB_HEIGHT / AF_LIB_HEIGHT match the actual GLB rest heights', () => {
  const scH = glbMeshHeight(join(ASSETS, 'SpaceChad_actionforge_85_clips_fit_rigged_anim.glb'));
  const auH = glbMeshHeight(join(ASSETS, 'import', 'austrim0.glb'));
  assert.ok(Math.abs(scH - SC_LIB_HEIGHT) < 0.06,
    `SC_LIB_HEIGHT ${SC_LIB_HEIGHT} drifted from spacechad.glb mesh height ${scH.toFixed(3)}`);
  assert.ok(Math.abs(auH - AF_LIB_HEIGHT) < 0.06,
    `AF_LIB_HEIGHT ${AF_LIB_HEIGHT} drifted from austrim0.glb mesh height ${auH.toFixed(3)}`);
  // the two families are genuinely different scales (the whole premise of the fix)
  assert.ok(SC_LIB_HEIGHT / AF_LIB_HEIGHT > 1.5, 'rig scale families must differ');
});

test('BUG-014: pure rescale helpers behave', () => {
  // isPositionTrack: only translation tracks carry rig-scale units
  assert.equal(isPositionTrack('hip.position'), true);
  assert.equal(isPositionTrack('ik_hand_gun.position'), true);
  assert.equal(isPositionTrack('hip.quaternion'), false);
  assert.equal(isPositionTrack('root.scale'), false);
  // scaleValues: multiplies every element, never mutates the input
  const vals = Object.freeze([1, -2, 0.5]);
  const out = scaleValues(vals, 2);
  assert.deepEqual([...out], [2, -4, 1]);
  assert.deepEqual([...vals], [1, -2, 0.5], 'input must not be mutated');
  // rescaleFactor: pass-through within family, ratio across, degenerate -> 1
  assert.equal(rescaleFactor(1.8, 1.8), 1);
  assert.ok(Math.abs(rescaleFactor(0.95, 1.8) - 0.5278) < 1e-3);
  assert.ok(Math.abs(rescaleFactor(1.8, 0.95) - 1.8947) < 1e-3);
  assert.equal(rescaleFactor(NaN, 1.8), 1);
  assert.equal(rescaleFactor(1.8, 0), 1);
});

test('BUG-014: SC shoot clip on the Austrim0 rig — gun above head raw, in the hand band rescaled', () => {
  // The reproduction: SpaceChad's pistol_shoot_fit puts ik_hand_gun at y≈1.43 (SC bone space).
  // Played raw on Austrim0 (0.95m rest), that is ABOVE the head — the floating-gun bug.
  const sc = gunTrackY(join(ASSETS, 'spacechad.clips.js'), 'pistol_shoot_fit');
  assert.ok(sc, 'spacechad.clips.js must carry pistol_shoot_fit');
  const rawMid = (sc.lo + sc.hi) / 2;
  assert.ok(rawMid > AF_LIB_HEIGHT,
    `raw SC gun y ${rawMid.toFixed(2)} should exceed the Austrim0 rest height ${AF_LIB_HEIGHT} (the bug)`);
  // The fix: rescale by (own rig / source rig) lands the socket back in the hand/chest band.
  const f = rescaleFactor(AF_LIB_HEIGHT, SC_LIB_HEIGHT);
  const scaledMid = rawMid * f;
  assert.ok(scaledMid > 0.3 && scaledMid < AF_LIB_HEIGHT,
    `rescaled gun y ${scaledMid.toFixed(2)} should sit in the hand band (0.3..${AF_LIB_HEIGHT}), not above the head`);
});

test('BUG-015: hintOrigin picks prediction when it drives the member, else the mirror', () => {
  const pred = { x: 5, y: 1, z: 5 };
  const mirror = { x: 3, y: 1, z: 3 };
  // client local player under prediction -> pred (the rendered position)
  assert.equal(hintOrigin(pred, mirror, true), pred);
  // authority (no prediction) or a non-local row -> mirror
  assert.equal(hintOrigin(null, mirror, true), mirror);
  assert.equal(hintOrigin(pred, mirror, false), mirror);
  // pred present but this row is not the predicted local player -> mirror (safety)
  assert.equal(hintOrigin(pred, mirror, false), mirror);
});