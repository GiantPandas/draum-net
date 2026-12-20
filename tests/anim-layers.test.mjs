// REQ-011 gate: the animation-layering channel contract, pinned at the data level against the
// REAL clip library (same decode as clips.test.mjs — META json + base64 DATA, no three import,
// unit lane stays browser-free). Three properties matter and are asserted here:
//   1. FILTER: the overlay clips keep every above-waist track (the gun's ik_hand_gun socket
//      included) and lose every lower-body one — the base channel keeps the full-body originals,
//      so legs pass through from the base at any overlay weight (the no-leg-freeze property).
//   2. ENVELOPE: overlayWeight rises 0 → peak over fadeIn, plateaus, falls to 0 by dur, and is
//      0 outside the clip's lifetime — the lifecycle the adapter delegates to (no stranding).
//   3. SEPARATION: resolveBaseState consumes locomotion flags only — an active overlay channel
//      is structurally invisible to it, and OverlayChannel expiry/cancel never touches the base.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  isLowerBodyTrack, upperBodyTrackList, withoutBoneTracks, overlayWeight, blendWeight,
  OVERLAY_BLEND, OVERLAY_PEAK_WEIGHT, OVERLAY_FADE, OverlayChannel, resolveBaseState, landHandoff,
  gaitFromMoveDir,
} from '../packages/features/anim-layers/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, '../games/rounds3d/assets/spacechad.clips.js'), 'utf8');
const META = JSON.parse(src.match(/const META = (\[[\s\S]*?\]);\r?\n/)[1]);

const OVERLAY_CLIPS = ['pistol_shoot_fit', 'pistol_reload_fit', 'hit_chest_fit'];
const clip = (name) => META.find((c) => c.name === name);

// ---------------------------------------------------------------- 1. the track filter

test('isLowerBodyTrack: the waist line splits the skeleton correctly', () => {
  for (const b of ['root', 'pelvis', 'spine_01', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r',
                   'foot_l', 'foot_r', 'ball_l', 'ball_r', 'ball_leaf_l', 'ball_leaf_r']) {
    assert.equal(isLowerBodyTrack(`${b}.position`), true, `${b} is lower body`);
    assert.equal(isLowerBodyTrack(`${b}.quaternion`), true, `${b} is lower body`);
  }
  for (const b of ['Head', 'neck_01', 'spine_02', 'spine_03', 'clavicle_l', 'clavicle_r',
                   'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r', 'hand_l', 'hand_r',
                   'ik_hand_gun', 'ik_hand_l', 'ik_hand_r', 'index_01_l', 'thumb_02_r']) {
    assert.equal(isLowerBodyTrack(`${b}.quaternion`), false, `${b} rides the overlay`);
  }
  // a bare name with no dot is judged whole (defensive: never crashes on odd input)
  assert.equal(isLowerBodyTrack('pelvis'), true);
  assert.equal(isLowerBodyTrack('Head'), false);
});

test('upperBodyTrackList: pure, order-preserving, strips exactly the lower body', () => {
  const tracks = [
    { name: 'root.position' }, { name: 'pelvis.quaternion' }, { name: 'spine_02.quaternion' },
    { name: 'thigh_l.quaternion' }, { name: 'upperarm_r.quaternion' }, { name: 'Head.quaternion' },
    { name: 'calf_r.position' }, { name: 'hand_l.quaternion' },
  ];
  const snapshot = tracks.map((t) => t.name);
  const out = upperBodyTrackList(tracks);
  assert.deepEqual(tracks.map((t) => t.name), snapshot, 'input must not be mutated');
  assert.notEqual(out, tracks, 'must return a new array');
  assert.deepEqual(out.map((t) => t.name),
    ['spine_02.quaternion', 'upperarm_r.quaternion', 'Head.quaternion', 'hand_l.quaternion']);
});

test('withoutBoneTracks: pure, order-preserving, drops exactly the named bones', () => {
  const tracks = [
    { name: 'spine_02.quaternion' }, { name: 'upperarm_r.quaternion' }, { name: 'spine_03.position' },
    { name: 'Head.quaternion' }, { name: 'ik_hand_gun.quaternion' }, { name: 'hand_l.quaternion' },
  ];
  const snapshot = tracks.map((t) => t.name);
  const out = withoutBoneTracks(tracks, ['spine_02', 'spine_03']);
  assert.deepEqual(tracks.map((t) => t.name), snapshot, 'input must not be mutated');
  assert.notEqual(out, tracks, 'must return a new array');
  assert.deepEqual(out.map((t) => t.name),
    ['upperarm_r.quaternion', 'Head.quaternion', 'ik_hand_gun.quaternion', 'hand_l.quaternion']);
});

test('BUG-020: gun overlays shed the torso twist but keep the arms + the gun socket', () => {
  // the game policy (rigged_avatar.js OVERLAYS_STRIP_TORSO): pistol_shoot_fit / pistol_reload_fit
  // drop spine_02/03 so the body stays on the aim yaw; hit_chest_fit keeps its torso (impact
  // flinch, not a sustained aim state). Asserted against the REAL clips, browser-free.
  const TORSO = ['spine_02', 'spine_03'];
  const boneSet = (tracks) => new Set(tracks.map((t) => t.name.slice(0, t.name.lastIndexOf('.'))));
  for (const name of ['pistol_shoot_fit', 'pistol_reload_fit']) {
    const upper = upperBodyTrackList(clip(name).tracks);
    assert.ok(boneSet(upper).has('spine_02') && boneSet(upper).has('spine_03'),
      `${name}: the waist filter keeps the torso (this test is about the game policy on top)`);
    const gun = boneSet(withoutBoneTracks(upper, TORSO));
    assert.ok(!gun.has('spine_02') && !gun.has('spine_03'), `${name}: torso stripped`);
    for (const b of ['clavicle_l', 'clavicle_r', 'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r',
                     'hand_l', 'hand_r', 'ik_hand_gun', 'neck_01', 'Head']) {
      assert.ok(gun.has(b), `${name}: policy must keep ${b} — the shot pose + gun would be empty`);
    }
  }
  const hit = boneSet(upperBodyTrackList(clip('hit_chest_fit').tracks));
  assert.ok(hit.has('spine_02') && hit.has('spine_03'), 'hit_chest_fit: the flinch keeps the torso');
});

test('the real overlay clips keep the gun socket and lose every lower-body track', () => {
  for (const name of OVERLAY_CLIPS) {
    const c = clip(name);
    assert.ok(c, `${name} must exist in the library`);
    // the library contract: every clip animates the gun socket — the overlay must keep it
    const gunBefore = c.tracks.filter((t) => t.name.startsWith('ik_hand_gun.'));
    assert.ok(gunBefore.length > 0, `${name}: the raw clip must animate ik_hand_gun`);
    const filtered = upperBodyTrackList(c.tracks);
    const gunAfter = filtered.filter((t) => t.name.startsWith('ik_hand_gun.'));
    assert.equal(gunAfter.length, gunBefore.length, `${name}: ik_hand_gun tracks must survive`);
    // nothing below the waist survives
    for (const t of filtered) {
      assert.equal(isLowerBodyTrack(t.name), false, `${name}: ${t.name} leaked past the filter`);
    }
    // the strip is exact: every removed track was lower body, every kept track was not
    const kept = new Set(filtered.map((t) => t.name));
    for (const t of c.tracks) {
      assert.equal(kept.has(t.name), !isLowerBodyTrack(t.name), `${name}: filter mismatch`);
    }
    // and the above-waist pose survives with substance (spine + arms + head at least)
    const bones = new Set(filtered.map((t) => t.name.split('.')[0]));
    for (const b of ['spine_02', 'spine_03', 'upperarm_l', 'upperarm_r', 'Head']) {
      assert.ok(bones.has(b), `${name}: overlay lost ${b} — the pose would be empty`);
    }
  }
});

test('the filter never leaks into the base channel: locomotion keeps its legs', () => {
  // the base channel plays the ORIGINAL clips — a sanity anchor that the library itself is
  // full-body where it matters (jog drives the legs; if this ever fails the asset changed)
  const jog = clip('jog_fwd_loop_fit');
  const bones = new Set(jog.tracks.map((t) => t.name.split('.')[0]));
  for (const b of ['pelvis', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r']) {
    assert.ok(bones.has(b), `jog_fwd_loop_fit must animate ${b} (the legs ARE the base channel)`);
  }
});

// ---------------------------------------------------------------- 2. the weight envelope

test('blendWeight: three\'s weighted average reproduces the Godot blend amount', () => {
  // a = w/(1+w) is the filtered-blend amount three's PropertyMixer produces for base weight 1
  // + overlay weight w; the round trip must be exact.
  for (const a of [0, 0.25, 0.5, 0.85, 0.95]) {
    const w = blendWeight(a);
    assert.ok(Math.abs(w / (1 + w) - a) < 1e-12, `round trip failed at a=${a}`);
  }
  // OVERLAY_BLEND is the Godot-style amount a; the peak weight w = a/(1-a) must round-trip
  const wPeak = blendWeight(OVERLAY_BLEND);
  assert.ok(Math.abs(wPeak / (1 + wPeak) - OVERLAY_BLEND) < 1e-12,
    'OVERLAY_BLEND round-trips through the peak weight');
  assert.ok(Math.abs(OVERLAY_PEAK_WEIGHT - 0.85 / 0.15) < 1e-12, 'peak weight = a/(1-a) at 0.85');
});

test('overlayWeight: 0 → peak → 0 inside the clip lifetime, 0 outside it', () => {
  const dur = 1.0, fadeIn = 0.2, fadeOut = 0.3, peak = 5;
  assert.equal(overlayWeight(-0.1, dur, fadeIn, fadeOut, peak), 0, 'before t=0 contributes nothing');
  assert.equal(overlayWeight(dur, dur, fadeIn, fadeOut, peak), 0, 'expiry contributes nothing');
  assert.equal(overlayWeight(dur + 1, dur, fadeIn, fadeOut, peak), 0);
  assert.equal(overlayWeight(0.5, 0, fadeIn, fadeOut, peak), 0, 'zero-duration clip never plays');
  assert.equal(overlayWeight(0.5, -1, fadeIn, fadeOut, peak), 0, 'negative duration is inert');
  // the rise: monotone 0 → peak across fadeIn, then a plateau at peak, then the fall to 0
  let prev = -1;
  for (let t = 0; t <= fadeIn; t += 0.01) {
    const w = overlayWeight(t, dur, fadeIn, fadeOut, peak);
    assert.ok(w >= prev - 1e-9, `rise must be monotone at t=${t}`);
    prev = w;
  }
  assert.ok(Math.abs(overlayWeight(fadeIn, dur, fadeIn, fadeOut, peak) - peak) < 1e-9, 'hits peak at fadeIn');
  assert.ok(Math.abs(overlayWeight(0.5, dur, fadeIn, fadeOut, peak) - peak) < 1e-9, 'plateau at peak');
  assert.ok(Math.abs(overlayWeight(dur - fadeOut / 2, dur, fadeIn, fadeOut, peak) - peak / 2) < 1e-9,
    'mid-fadeout is half peak');
  // and the real clips leave a plateau: fadeIn + fadeOut must fit well inside every duration
  for (const name of OVERLAY_CLIPS) {
    const [fin, fout] = OVERLAY_FADE[name];
    const d = clip(name).d;
    assert.ok(fin + fout < d * 0.9, `${name}: fades must leave a plateau (d=${d})`);
    assert.ok(overlayWeight(d * 0.5, d, fin, fout) > 0, `${name}: envelope alive mid-clip`);
    assert.equal(overlayWeight(d, d, fin, fout), 0, `${name}: envelope dead at expiry`);
  }
});

// ---------------------------------------------------------------- 3. the channel lifecycle

test('OverlayChannel: trigger, envelope sample, expiry clears exactly once (no stranding)', () => {
  const ch = new OverlayChannel();
  assert.equal(ch.sample(0), null, 'idle channel samples null');
  ch.trigger('pistol_shoot_fit', 10, { dur: 0.6, fadeIn: 0.05, fadeOut: 0.08 });
  assert.equal(ch.current.name, 'pistol_shoot_fit');
  const mid = ch.sample(10.3);
  assert.ok(mid > 0 && mid <= OVERLAY_PEAK_WEIGHT + 1e-9, 'mid-clip sample is inside the envelope');
  // expiry: the first sample after the clip's lifetime returns null and clears — the adapter
  // stops the action. ("Exactly at dur" is not an observable frame boundary — float64 subtraction
  // lands either side of it, and the envelope is ~0 in the last instant either way; the runtime
  // contract is "nothing survives the clip's end".)
  assert.equal(ch.sample(10.6 + 1e-6), null, 'post-expiry sample is null');
  assert.equal(ch.current, null, 'expiry clears the slot — nothing strands');
  assert.equal(ch.sample(11), null, 'and stays null');
});

test('OverlayChannel: cancel-on-trigger replaces the active slot (the old one-shot is gone)', () => {
  const ch = new OverlayChannel();
  ch.trigger('pistol_shoot_fit', 0, { dur: 0.6 });
  ch.trigger('pistol_reload_fit', 0.1, { dur: 1.6 });
  assert.equal(ch.current.name, 'pistol_reload_fit', 'the new one-shot owns the channel');
  const w = ch.sample(0.2);
  assert.ok(w > 0, 'the replacement envelope runs from its own trigger time');
  // the replaced slot is not sampled anymore — one channel, one active one-shot: at t=0.65 the
  // shoot (lifetime 0..0.6) is gone; the reload (lifetime 0.1..1.7) must still be alive
  assert.ok(ch.sample(0.65) > 0, 'at t=0.65 the replacement is alive — the expired shoot slot is gone');
  ch.clear();
  assert.equal(ch.sample(0.7), null, 'clear() ends the channel without waiting for expiry');
});

test('OverlayChannel: a sample before the trigger time is inert (defensive, clears)', () => {
  const ch = new OverlayChannel();
  ch.trigger('hit_chest_fit', 5, { dur: 0.3 });
  assert.equal(ch.sample(4.9), null, 'pre-trigger sample is null');
  assert.equal(ch.current, null, 'pre-trigger sample clears the slot');
});

// ---------------------------------------------------------------- 4. the base resolver separation

const FLAGS = { dance: false, block: false, air: false, airEntryT: 0, takeoffWin: 0.25,
                walking: false, mouth: 0 };

test('resolveBaseState: locomotion flags only — dance/block/air/jog/talking/idle precedence', () => {
  assert.equal(resolveBaseState({ ...FLAGS }), 'pistol_idle_loop_fit', 'idle is the armed default');
  assert.equal(resolveBaseState({ ...FLAGS, walking: true }), 'jog_fwd_loop_fit');
  assert.equal(resolveBaseState({ ...FLAGS, walking: true, mouth: 0.5 }), 'jog_fwd_loop_fit',
    'locomotion outranks talking');
  assert.equal(resolveBaseState({ ...FLAGS, mouth: 0.5 }), 'idle_talking_loop_fit');
  assert.equal(resolveBaseState({ ...FLAGS, mouth: 0.08 }), 'pistol_idle_loop_fit',
    'the talking threshold is exclusive');
  assert.equal(resolveBaseState({ ...FLAGS, air: true, airEntryT: 0.1 }), 'jump_start_fit');
  assert.equal(resolveBaseState({ ...FLAGS, air: true, airEntryT: 0.3 }), 'jump_loop_fit');
  assert.equal(resolveBaseState({ ...FLAGS, block: true }), 'idle_shield_loop_fit');
  assert.equal(resolveBaseState({ ...FLAGS, block: true, walking: true }), 'idle_shield_loop_fit',
    'the shield owns the body while it is up');
  assert.equal(resolveBaseState({ ...FLAGS, dance: true }), 'dance_loop_fit');
  assert.equal(resolveBaseState({ ...FLAGS, dance: true, block: true, walking: true }),
    'dance_loop_fit', 'dance is the top precedence (end/draft phase owns everyone)');
});

test('resolveBaseState: gait picks the directional locomotion cycle (BUG-018)', () => {
  assert.equal(resolveBaseState({ ...FLAGS, walking: true }), 'jog_fwd_loop_fit',
    'gait defaults to the forward jog');
  assert.equal(resolveBaseState({ ...FLAGS, walking: true, gait: 'back' }), 'jog_back_loop_fit');
  assert.equal(resolveBaseState({ ...FLAGS, walking: true, gait: 'strafe_l' }), 'jog_strafe_l_loop_fit');
  assert.equal(resolveBaseState({ ...FLAGS, walking: true, gait: 'strafe_r' }), 'jog_strafe_r_loop_fit');
  assert.equal(resolveBaseState({ ...FLAGS, walking: true, gait: 'diagonal' }), 'jog_fwd_loop_fit',
    'an unknown gait falls back to forward — a bank without the clips degrades cleanly');
  assert.equal(resolveBaseState({ ...FLAGS, gait: 'back' }), 'pistol_idle_loop_fit',
    'gait is ignored when not walking');
  assert.equal(resolveBaseState({ ...FLAGS, air: true, airEntryT: 0.3, gait: 'back' }), 'jump_loop_fit',
    'air outranks gait');
  assert.equal(resolveBaseState({ ...FLAGS, block: true, walking: true, gait: 'strafe_r' }),
    'idle_shield_loop_fit', 'the shield owns the body regardless of gait');
});

test('gaitFromMoveDir: the sign convention maps move direction vs facing to the right cycle (BUG-018)', () => {
  const G = gaitFromMoveDir;
  // yaw 0 => facing +Z, right +X (three.js right-handed, Y-up)
  assert.equal(G(0, 1, 0, true), 'fwd', 'along +Z while facing +Z is forward');
  assert.equal(G(0, -1, 0, true), 'back', 'along -Z is backpedalling');
  assert.equal(G(1, 0, 0, true), 'strafe_r', 'along +X (right of facing) strafes right');
  assert.equal(G(-1, 0, 0, true), 'strafe_l', 'along -X (left of facing) strafes left');
  // the facing frame rotates with yaw: yaw=PI/2 => facing +X, right -Z
  assert.equal(G(1, 0, Math.PI / 2, true), 'fwd', 'facing +X, moving +X is forward');
  assert.equal(G(0, -1, Math.PI / 2, true), 'strafe_r', 'facing +X, moving -Z strafes right');
  assert.equal(G(0, 1, Math.PI / 2, true), 'strafe_l', 'facing +X, moving +Z (its left) strafes left');
  assert.equal(G(-1, 0, Math.PI / 2, true), 'back', 'facing +X, moving -X backpedals');
  // diagonals land in the bands (45° is still forward; ~63° is a strafe; ~153° is back)
  assert.equal(G(1, 1, 0, true), 'fwd', 'a 45° diagonal reads as forward');
  assert.equal(G(1, 0.5, 0, true), 'strafe_r', 'a shallow forward-right diagonal strafes right');
  assert.equal(G(0.5, -1, 0, true), 'back', 'a mostly-backward diagonal backpedals');
  assert.equal(G(-1, -0.5, 0, true), 'strafe_l', 'a backward-left diagonal strafes left');
  // gates: idle resets to forward; a weak direction holds the previous gait (no decel flicker)
  assert.equal(G(0, -1, 0, false), 'fwd', 'not walking resets to forward');
  assert.equal(G(0.1, 0.05, 0, true, 'back'), 'back', 'a below-deadband direction holds the last gait');
});

test('the no-leg-freeze property: an active overlay cannot change the resolved base state', () => {
  // the structural gate: the resolver's INPUT is locomotion flags — an OverlayChannel instance
  // is not (and cannot become) an input, so no overlay state can ever freeze the legs. Drive a
  // full one-shot lifecycle against a walking resolver and the base never leaves jog.
  const ch = new OverlayChannel();
  ch.trigger('pistol_shoot_fit', 0, { dur: 0.6 });
  for (let t = 0; t <= 1.0; t += 0.05) {
    ch.sample(t); // overlay lives, expires, and clears across this sweep
    const base = resolveBaseState({ ...FLAGS, walking: true });
    assert.equal(base, 'jog_fwd_loop_fit', `base left jog at t=${t} — the freeze bug is back`);
  }
  // and the tripwire mirror the runtime keeps: an overlay clip name never becomes the base
  assert.equal(OVERLAY_CLIPS.includes(resolveBaseState({ ...FLAGS, walking: true })), false);
});

// ---------------------------------------------------------------- 5. the landing impact beat (playtest #7)

test('landHandoff: a MOVING landing hands back after the impact beat — the legs never slide', () => {
  // The bug: the landing crouch (jump_land_fit) was held as a BASE one-shot for its FULL duration,
  // so a player who landed and kept running slid across the ground in the crouch pose for over a
  // second ("I can almost count to three before I run"). The handoff releases the hold once the
  // impact beat has played, so the resolver (jog) takes the legs back within a few frames.
  const IMPACT = 0.26;
  // during the impact beat the crouch holds — the landing still reads as a landing
  assert.equal(landHandoff('jump_land_fit', true, 0.0, IMPACT), false, 'impact-beat start holds');
  assert.equal(landHandoff('jump_land_fit', true, 0.15, IMPACT), false, 'mid impact-beat holds');
  // once the beat has played AND the player is moving, hand back so the jog resumes
  assert.equal(landHandoff('jump_land_fit', true, IMPACT, IMPACT), true, 'hands back at the beat');
  assert.equal(landHandoff('jump_land_fit', true, 0.5, IMPACT), true, 'hands back well past the beat');
  // a landing that comes to a STOP plays the full crouch — a flourish, not a slide
  assert.equal(landHandoff('jump_land_fit', false, 0.5, IMPACT), false, 'a stopped landing holds its crouch');
  assert.equal(landHandoff('jump_land_fit', false, 99, IMPACT), false, 'stopped landing never hands back early');
  // only the landing one-shot hands back early — every other base one-shot/loop holds as before
  assert.equal(landHandoff('jump_start_fit', true, 99, IMPACT), false, 'jump_start holds');
  assert.equal(landHandoff('pistol_idle_loop_fit', true, 99, IMPACT), false, 'a loop is not a held one-shot');
});

test('landHandoff: the moving-landing hold is bounded to the impact beat, not the full clip', () => {
  // pin the playtest complaint numerically against the REAL library: a player moving on touchdown
  // is back in the jog within the impact beat, not the crouch's full ~1.27s hold (+ 0.12s air lag)
  const IMPACT = 0.26;
  const land = clip('jump_land_fit');
  assert.ok(land, 'jump_land_fit must exist in the library');
  assert.ok(land.d > 1.0, `sanity: the landing crouch is a long clip (d=${land.d}s)`);
  // sweep: the handoff fires exactly once, at the impact beat
  let handoffT = null;
  for (let t = 0; t <= land.d; t += 0.01) {
    if (landHandoff('jump_land_fit', true, t, IMPACT)) { handoffT = t; break; }
  }
  assert.ok(handoffT !== null, 'a moving landing always hands back');
  assert.ok(Math.abs(handoffT - IMPACT) < 0.011, `hands back at the impact beat (t=${handoffT})`);
  assert.ok(handoffT < land.d * 0.35,
    `the slide is bounded to the ${IMPACT}s beat, not the crouch's full ${land.d}s`);
});