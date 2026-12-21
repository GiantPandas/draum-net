// Rounds 3D pure-rules lane, no browser: card stat derivation and REQ-013 re-target range math.
// Tuning regressions here (a dead card, a re-target window that vanished with the damping) fail in
// seconds instead of needing a live match.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url'; // REQ-032: file-path sound entries must resolve to real assets (existsSync comes from the hoisted node:fs import below)
import { computeStats, CARD_POOL } from '../games/rounds3d/scripts/cards.js';
import { angleDelta, WEAPON, HP, PLAYER_R, GUN_Y, padAimDistance, PAD_AIM_MIN, PAD_AIM_MAX, moveBasis, poisonTick, POISON_TIME } from '../games/rounds3d/scripts/level.js';
import { straightAim, spreadAim, otsShotVelocity, OTS_AIM_MIN_FWD, surfaceAimPoint } from '../games/rounds3d/scripts/ballistics.js';
import { LEVELS } from '../games/rounds3d/scripts/levels.js';

test('targetbounce works standalone — it grants the bounce that arms homing', () => {
  const { w } = computeStats(['targetbounce']);
  assert.equal(w.homing, true);
  assert.ok(w.bounces >= 1, '0 bounces: the bullet dies on the first pillar touch and homing can never arm');
});

test('ricochet stacks onto targetbounce', () => {
  const { w } = computeStats(['targetbounce', 'ricochet']);
  assert.equal(w.homing, true);
  assert.equal(w.bounces, 3); // 1 from targetbounce + 2 from ricochet
});

test('the block bank is a reload cadence, not a cooldown', () => {
  const base = computeStats([]).p;
  assert.equal(base.blockT, 0.35);   // a split-second window — brutal on purpose (author-confirmed)
  assert.equal(base.blockRl, 5);     // one charge per 5s — the cooldown IS the reload
  assert.equal(base.blockBank, 1);   // you spawn with one banked; empty = naked punishment, no buffering
});

test('battery recharges block charges on weapon reload; block cards stay pure data', () => {
  const p = computeStats(['battery']).p;
  assert.equal(p.reloadCharge, 1);
  // stacking two batteries doubles the recharge; block stat cards add/multiply their own knobs
  assert.equal(computeStats(['battery', 'battery']).p.reloadCharge, 2);
});

// The dead-card guard: a card that computes but never applies is this lane's whole reason to exist.
// Every pool entry must derive exactly its documented numbers (stacking included), so a re-tune or
// an accumulation-rule typo fails in milliseconds instead of in a live match nobody notices.
test('every card derives its documented stats', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
  const cases = [
    ['beetle', ({ p }) => near(p.regen, 2)],
    ['killer', ({ p }) => { near(p.crit, 0.25); near(p.critMul, 2); }],
    ['immovable', ({ p }) => near(p.knockResist, 0.25)],
    ['unstoppable', ({ w }) => near(w.knock, WEAPON.knock * 1.8)],
    ['secondwind', ({ p }) => near(p.lowHpSpeed, 1.35)],
    ['deadeye', ({ p }) => near(p.deadeye, 0.4)],
    ['moonboots', ({ p }) => near(p.gravMul, 0.7)],
    ['mending', ({ p }) => near(p.reloadHeal, 10)],
    ['vengeance', ({ p }) => near(p.parryDmg, 1.6)],
    ['bigshield', ({ p }) => near(p.blockR, 1.4)],
    ['quickcharge', ({ p }) => near(p.blockRl, 5 * 0.7)],
    ['backupcell', ({ p }) => near(p.blockBank, 2)], // base bank 1 + this card's +1
    ['longrange', ({ w }) => near(w.life, WEAPON.life * 1.6)],
    ['glass', ({ w, p }) => { near(w.dmg, WEAPON.dmg * 1.6); near(p.maxhp, HP - 30); }],
  ];
  for (const [id, check] of cases) check(computeStats([id]), id);
  // stacking: multipliers compound, additions accumulate (two of the same card in one build)
  near(computeStats(['immovable', 'immovable']).p.knockResist, 0.25 * 0.25);
  near(computeStats(['quickcharge', 'quickcharge']).p.blockRl, 5 * 0.7 * 0.7);
  assert.equal(computeStats(['backupcell', 'backupcell']).p.blockBank, 3); // base 1 + two cards' +1 each
});

test('the pool is renderable: unique ids, name and desc on every card', () => {
  const ids = new Set();
  for (const c of CARD_POOL) {
    assert.ok(c.id && c.name && c.desc, `card ${c.id ?? '?'} missing name/desc`);
    ids.add(c.id);
  }
  assert.equal(ids.size, CARD_POOL.length, 'duplicate card id');
});

test('angleDelta wraps into [-π, π] and takes the short way round', () => {
  assert.ok(Math.abs(angleDelta(0, Math.PI / 2) - Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(angleDelta(0, -Math.PI / 2) + Math.PI / 2) < 1e-9);
  // crossing the ±π seam the short way is +0.2 rad, not the long way round (-6.08)
  assert.ok(Math.abs(angleDelta(Math.PI - 0.1, -(Math.PI - 0.1)) - 0.2) < 1e-9);
});

/**
 * Straight-trajectory homing gate (2026-12-19 revert): homing rounds re-aim DEAD STRAIGHT at the
 * nearest foe on a bounce. The old solveLaunch-arc reach tests died with BULLET_GRAV=0 — the
 * solver declines, so re-target reach is no longer a solver-range limit; the dodge window is now
 * the no-leading straight re-aim + the round's life lease. These pin the re-aim contract that
 * replaced it: speed preserved exactly, direction at the target, degenerate-safe.
 */
test('homing straight re-aim preserves speed and points at the target', () => {
  const sp = WEAPON.speed * WEAPON.bounceKeep; // 13 u/s after one bounce (the damped re-aim speed)
  const v = straightAim(0, GUN_Y, 0, 12, GUN_Y + 1.2, -5, sp);
  assert.ok(v, 'a clear foe re-aims');
  const mag = Math.hypot(v.vx, v.vy, v.vz);
  assert.ok(Math.abs(mag - sp) < 1e-9, `speed preserved exactly: |v|=${mag} vs ${sp}`);
  const dx = 12, dy = 1.2, dz = -5, L = Math.hypot(dx, dy, dz); // the unit vector toward the target
  assert.ok(Math.abs(v.vx / mag - dx / L) < 1e-9, 'x aims at the target');
  assert.ok(Math.abs(v.vy / mag - dy / L) < 1e-9, 'y aims at the target');
  assert.ok(Math.abs(v.vz / mag - dz / L) < 1e-9, 'z aims at the target');
});

test('homing straight re-aim is degenerate-safe', () => {
  assert.equal(straightAim(0, 1, 0, 0, 1, 0, 13), null, 'foe at the bounce point keeps the reflection');
  assert.equal(straightAim(0, 1, 0, 5, 1, 0, 0), null, 'zero speed is degenerate');
});

/**
 * OTS crosshair aim (author playtest 2026-12-19): the round must fly from the muzzle TO the
 * crosshair's aim point — not along the camera's own yaw/pitch (the shoulder rig's parallax made
 * that miss the target). These gates prove the new `spreadAim`: the centre pellet flies AT the aim
 * point and ARRIVES there, the volley's spread fans about Y without breaking speed or the vertical
 * slope, and a degenerate aim point is safe (the caller falls back to the aim ray).
 */
test('OTS crosshair aim: centre pellet flies AT the aim point and arrives', () => {
  const speed = WEAPON.speed;
  const mz = [0, GUN_Y, 0]; // the muzzle
  const aimPt = [8, GUN_Y + 2, -6]; // the crosshair's resolved target (up + to the left)
  const v = spreadAim(mz[0], mz[1], mz[2], aimPt[0], aimPt[1], aimPt[2], 0, speed);
  assert.ok(v, 'a clear aim point gives a velocity');
  const mag = Math.hypot(v.vx, v.vy, v.vz);
  assert.ok(Math.abs(mag - speed) < 1e-9, `speed preserved exactly: |v|=${mag} vs ${speed}`);
  // BULLET_GRAV=0 → dead-straight flight: pos(t) = muzzle + v·t must ARRIVE at the aim point.
  const d = [aimPt[0] - mz[0], aimPt[1] - mz[1], aimPt[2] - mz[2]];
  const t = Math.hypot(d[0], d[1], d[2]) / speed; // flight time to the target
  const px = mz[0] + v.vx * t, py = mz[1] + v.vy * t, pz = mz[2] + v.vz * t;
  assert.ok(Math.hypot(px - aimPt[0], py - aimPt[1], pz - aimPt[2]) < 1e-6,
    `the round arrives at the crosshair point: (${px.toFixed(2)},${py.toFixed(2)},${pz.toFixed(2)})`);
});

test('OTS crosshair aim: spread fans about Y, preserving speed and the vertical slope', () => {
  const speed = WEAPON.speed;
  const mz = [0, GUN_Y, 0];
  const aimPt = [10, GUN_Y + 1, -4];
  const half = 0.1; // a representative fan (the base weapon's spread is 0; cards grant spread)
  const vL = spreadAim(mz[0], mz[1], mz[2], aimPt[0], aimPt[1], aimPt[2], -half, speed);
  const vC = spreadAim(mz[0], mz[1], mz[2], aimPt[0], aimPt[1], aimPt[2], 0, speed);
  const vR = spreadAim(mz[0], mz[1], mz[2], aimPt[0], aimPt[1], aimPt[2], half, speed);
  for (const [label, v] of [['left', vL], ['centre', vC], ['right', vR]]) {
    assert.ok(v, `${label} pellet has a velocity`);
    const mag = Math.hypot(v.vx, v.vy, v.vz);
    assert.ok(Math.abs(mag - speed) < 1e-9, `${label} pellet speed is exactly ${speed}`);
    assert.ok(Math.abs(v.vy - vC.vy) < 1e-9, `${label} pellet keeps the centre's vertical slope`);
  }
  // the fan is horizontal: left and right pellets diverge in the XZ plane
  const angL = Math.atan2(vL.vx, vL.vz), angR = Math.atan2(vR.vx, vR.vz);
  assert.ok(Math.abs(angL - angR) > 1e-3, 'the spread fans the horizontal direction');
});

test('OTS crosshair aim is degenerate-safe', () => {
  assert.equal(spreadAim(0, 1, 0, 0, 1, 0, 0, 13), null, 'aim point at the muzzle falls back');
  assert.equal(spreadAim(0, 1, 0, 5, 1, 0, 0, 0), null, 'zero speed is degenerate');
});

/**
 * BUG-017 (player report 2026-12-19, one day after the crosshair-aim fix landed): below the
 * horizon the OTS centre ray's deck/plane hit lands BEHIND the player — the camera sits ~2u up
 * and ~4.6u back — and aiming the round AT that point fired shots sideways and backwards (the
 * repro probe: spreadAim(muzzle → a point 2.8u behind) returns vz ≈ -25.8, nearly full speed
 * backwards). `otsShotVelocity` gates the aim-point fire on FORWARD distance (OTS_AIM_MIN_FWD)
 * and falls back to the aim ray — the stable pre-regression behavior. These gates reproduce the
 * report and pin the contract both ways: a FORWARD aim point still gets the round (it arrives),
 * a degenerate one never turns the shot around.
 */
test('BUG-017: an aim point behind the player fires FORWARD along the ray, never backwards', () => {
  const speed = WEAPON.speed;
  const muzzle = [0, 1.05, 0]; // player at the origin, grounded
  const aim = [0, 1];          // facing +z
  // the report's exact geometry: a steep down-look whose centre-ray hit lands 2.8u BEHIND the
  // player, shifted 0.3u right by the shoulder rig
  const behind = [0.3, 1.0, -2.8];
  const v = otsShotVelocity(muzzle, aim, behind, -0.7, 0, speed);
  assert.ok(v, 'a velocity always comes back');
  assert.ok(v.vz > 0, `the shot fires FORWARD, not backwards (vz=${v.vz.toFixed(2)})`);
  assert.ok(v.vy < 0, 'and it still drops at the aim pitch');
  const mag = Math.hypot(v.vx, v.vy, v.vz);
  assert.ok(Math.abs(mag - speed) < 1e-9, `speed preserved exactly: |v|=${mag}`);
  const hlen = Math.hypot(v.vx, v.vz);
  const hdot = (v.vx * aim[0] + v.vz * aim[1]) / hlen;
  assert.ok(hdot > 0.999, `horizontal direction rides the view yaw (hdot=${hdot.toFixed(4)})`);
});

test('BUG-017: a behind-LEFT aim point does not swing the shot sideways', () => {
  const speed = WEAPON.speed;
  const aim = [0, 1];
  // behind and to the left — the ~165° swing case focusConvergedAim's docs record for yaw
  const v = otsShotVelocity([0, 1.05, 0], aim, [-1.2, 1.0, -2.0], -0.9, 0, speed);
  const hlen = Math.hypot(v.vx, v.vz);
  const hdot = (v.vx * aim[0] + v.vz * aim[1]) / hlen;
  assert.ok(hdot > 0.999, `no sideways swing — the shot rides the view yaw (hdot=${hdot.toFixed(4)})`);
  assert.ok(v.vz > 0, 'still forward');
  // a non-unit aim vector normalizes to the same shot (wire aim is norm2'd, but be safe)
  const v2 = otsShotVelocity([0, 1.05, 0], [0, 2], [-1.2, 1.0, -2.0], -0.9, 0, speed);
  assert.ok(Math.abs(v2.vx - v.vx) < 1e-9 && Math.abs(v2.vy - v.vy) < 1e-9 && Math.abs(v2.vz - v.vz) < 1e-9,
    'aim normalization does not change the shot');
});

test('OTS direct fire: a FORWARD aim point still gets the round — it arrives at the point', () => {
  const speed = WEAPON.speed;
  const muzzle = [0, 1.05, 0];
  const aim = [0, 1];
  // down-and-ahead: the "aim down at a target/deck in front of me" case the crosshair fix exists for
  const aimPt = [0.2, 0.4, 6]; // below the muzzle, 6u ahead
  const v = otsShotVelocity(muzzle, aim, aimPt, -0.2, 0, speed);
  assert.ok(v, 'a forward aim point gives a velocity');
  const mag = Math.hypot(v.vx, v.vy, v.vz);
  assert.ok(Math.abs(mag - speed) < 1e-9, `speed preserved: |v|=${mag}`);
  // straight flight (BULLET_GRAV=0): pos(t) = muzzle + v·t must ARRIVE at the aim point
  const d = [aimPt[0] - muzzle[0], aimPt[1] - muzzle[1], aimPt[2] - muzzle[2]];
  const t = Math.hypot(d[0], d[1], d[2]) / speed;
  const px = muzzle[0] + v.vx * t, py = muzzle[1] + v.vy * t, pz = muzzle[2] + v.vz * t;
  assert.ok(Math.hypot(px - aimPt[0], py - aimPt[1], pz - aimPt[2]) < 1e-6,
    `the round arrives at the forward aim point: (${px.toFixed(2)},${py.toFixed(2)},${pz.toFixed(2)})`);
});

test('OTS direct fire: the forward gate is a distance threshold with an aim-ray fallback', () => {
  const speed = WEAPON.speed;
  const muzzle = [0, 1.05, 0];
  const aim = [0, 1];
  // exactly at the threshold, level with the muzzle: aimed AT the point → dead ahead at full speed
  const atGate = [0, 1.05, OTS_AIM_MIN_FWD];
  const vAt = otsShotVelocity(muzzle, aim, atGate, -0.5, 0, speed);
  assert.ok(Math.abs(vAt.vz - speed) < 1e-9 && Math.abs(vAt.vy) < 1e-9 && Math.abs(vAt.vx) < 1e-9,
    `at the gate the round aims AT the point (vz=${vAt.vz.toFixed(2)}, vy=${vAt.vy.toFixed(2)})`);
  // just under the threshold: the aim ray takes over — direction = view yaw + aimPitch exactly
  const pitch = -0.5;
  const under = [0, 1.05, OTS_AIM_MIN_FWD - 0.1];
  const vUn = otsShotVelocity(muzzle, aim, under, pitch, 0, speed);
  const cp = Math.cos(pitch);
  assert.ok(Math.abs(vUn.vx) < 1e-9, 'ray fallback: no lateral drift');
  assert.ok(Math.abs(vUn.vy - Math.sin(pitch) * speed) < 1e-9, 'ray fallback: vy = sin(pitch)·speed');
  assert.ok(Math.abs(vUn.vz - cp * speed) < 1e-9, 'ray fallback: vz = cos(pitch)·speed (forward)');
  // no aim point at all (old client / stick fallback): the aim ray
  const vNull = otsShotVelocity(muzzle, aim, null, pitch, 0, speed);
  assert.ok(Math.abs(vNull.vy - Math.sin(pitch) * speed) < 1e-9 && Math.abs(vNull.vz - cp * speed) < 1e-9,
    'null aim point fires the aim ray');
});

/**
 * BUG-021 (player report 2026-12-19): "bullets aimed at certain downward angled angle off to the
 * side." In OTS a shallow down-aim resolved the aim point to the y=1.0 "aim plane" — level with
 * the muzzle (GUN_Y=1.05). Since REQ-021 rounds fly dead straight (BULLET_GRAV=0, no arc to drop
 * them onto the floor), so a shallow down shot left the barrel nearly horizontal, drifted 5-21°
 * sideways by the shoulder-camera offset, and sailed 40-130u PAST the ground under the crosshair.
 * The fix resolves the aim point to the surface the ray actually hits (ground/deck). These gates
 * pin it: the aim point sits on the ground (not the y=1.0 plane), and the straight round fired
 * from the muzzle lands ON the crosshair's ground point.
 */
test('BUG-021: OTS shallow down-aim resolves to the ground surface, not the y=1.0 plane', () => {
  // the OTS shoulder camera: ~2u above the player's feet, ~4.6u back, 0.62u to the right shoulder
  const o = [-0.62, 2.05, -4.6];
  const pitch = -8 * Math.PI / 180; // a shallow down-aim (the broken window)
  const d = [0, Math.sin(pitch), Math.cos(pitch)]; // yaw = 0 → +z
  const pt = surfaceAimPoint(o[0], o[1], o[2], d[0], d[1], d[2], [], 0);
  assert.ok(pt, 'a down-ray resolves to a surface');
  assert.ok(Math.abs(pt[1]) < 1e-9, `the aim point sits on the ground (y=0), not the y=1.0 plane (y=${pt[1]})`);
  assert.ok(pt[2] > 0, 'and it is FORWARD of the player');
  // a level/up ray resolves to no surface — the caller uses a far point along the ray
  assert.equal(surfaceAimPoint(o[0], o[1], o[2], 0, 0.1, 0.99, [], 0), null, 'an up-ray reaches no surface');
});

test('BUG-021: a shallow down-aim round lands ON the crosshair ground point, not tens of units past it', () => {
  const speed = WEAPON.speed;
  const o = [-0.62, 2.05, -4.6]; // the OTS camera
  const pitch = -8 * Math.PI / 180;
  const d = [0, Math.sin(pitch), Math.cos(pitch)];
  const aimPt = surfaceAimPoint(o[0], o[1], o[2], d[0], d[1], d[2], [], 0);
  // the muzzle rides the shoulder rig: ~1u up, slightly forward + right of the player centre
  const muzzle = [0.1, GUN_Y, 0.45];
  const v = otsShotVelocity(muzzle, [0, 1], aimPt, pitch, 0, speed);
  assert.ok(v, 'a velocity comes back');
  const mag = Math.hypot(v.vx, v.vy, v.vz);
  assert.ok(Math.abs(mag - speed) < 1e-9, `speed preserved: |v|=${mag}`);
  // straight flight (BULLET_GRAV=0): the round must ARRIVE at the aim point (the ground under the
  // crosshair). The old y=1.0-plane aim sent this round ~50u out; the surface aim lands it on target.
  const t = Math.hypot(aimPt[0] - muzzle[0], aimPt[1] - muzzle[1], aimPt[2] - muzzle[2]) / speed;
  const px = muzzle[0] + v.vx * t, py = muzzle[1] + v.vy * t, pz = muzzle[2] + v.vz * t;
  const miss = Math.hypot(px - aimPt[0], py - aimPt[1], pz - aimPt[2]);
  assert.ok(miss < 1e-6, `the round lands on the crosshair ground point (miss=${miss.toExponential(2)}u)`);
  // and the landing is on the ground (y≈0), forward — not a horizontal sail into the sky/void
  assert.ok(Math.abs(py) < 1e-6, `the landing sits on the ground plane (y=${py.toExponential(2)})`);
});

test('BUG-021: a deck under the crosshair wins over the ground (nearest surface)', () => {
  const o = [0, 2.05, -4.6];
  const pitch = -20 * Math.PI / 180;
  const d = [0, Math.sin(pitch), Math.cos(pitch)];
  // a deck right in the ray's path at h=0.7 (the ray crosses it before reaching the ground)
  const deckZ = o[2] + d[2] * ((0.7 - o[1]) / d[1]);
  const deck = { x: 0, z: deckZ, hw: 2, hd: 2, h: 0.7 };
  const pt = surfaceAimPoint(o[0], o[1], o[2], d[0], d[1], d[2], [deck], 0);
  assert.ok(pt, 'a down-ray over a deck resolves');
  assert.ok(Math.abs(pt[1] - 0.7) < 1e-9, `the deck top wins (y=${pt[1]}), not the ground`);
});

// Arena authoring lane: levels.js is data, but bad data (a spawn inside a wall, an unreachable
// platform, two slots breathing on each other) only shows up in a live match. These guards fail in
// milliseconds instead — the same dead-card discipline applied to layout.
test('every arena is spawnable and traversable', () => {
  const MAX_JUMP_GAP = 4.5; // apex ~1.8u, airtime ~0.76s at SPEED 8: beyond this a sat is a death trap
  for (const lv of LEVELS) {
    const ground = [{ x: lv.island.x, z: lv.island.z, r: lv.island.r }, ...lv.sats];
    assert.ok(lv.spawns.length >= 8, `${lv.id}: needs at least 8 spawn slots`);
    for (const [sx, sz] of lv.spawns) {
      const onGround = ground.some((g) => Math.hypot(sx - g.x, sz - g.z) <= g.r - 0.5);
      assert.ok(onGround, `${lv.id}: spawn (${sx},${sz}) floats off every platform`);
      for (const p of lv.pillars) {
        const dx = Math.max(Math.abs(sx - p.x) - p.hw, 0);
        const dz = Math.max(Math.abs(sz - p.z) - p.hd, 0);
        assert.ok(Math.hypot(dx, dz) > PLAYER_R + 0.1, `${lv.id}: spawn (${sx},${sz}) overlaps a pillar`);
      }
    }
    // slots stand apart: no two spawns closer than two body radii (spawn overlap = instant shove war)
    for (let i = 0; i < lv.spawns.length; i++) {
      for (let j = i + 1; j < lv.spawns.length; j++) {
        const [ax, az] = lv.spawns[i];
        const [bx, bz] = lv.spawns[j];
        assert.ok(Math.hypot(ax - bx, az - bz) > PLAYER_R * 2, `${lv.id}: slots ${i}/${j} overlap`);
      }
    }
    // satellites are optional but if present must be jump-reachable from the island (or vice versa):
    // every sat's edge gap to the island stays within one jump
    for (const s of lv.sats) {
      const gap = Math.hypot(s.x - lv.island.x, s.z - lv.island.z) - s.r - lv.island.r;
      assert.ok(gap <= MAX_JUMP_GAP, `${lv.id}: satellite edge gap ${gap.toFixed(2)}u exceeds a jump`);
    }
    // pillars stand on solid ground: center inside the island (a box floating past the rim is cover
    // nobody can use). Slight cap/edge overhang is allowed — rim cover is a design choice — but the
    // CAP must not chew through the rim curb torus itself (author note #4, 2026-12-16: the Ring's
    // old corner sat at 18.3u on an r=18 island and visibly clipped the ring wall)
    for (const p of lv.pillars) {
      assert.ok(Math.hypot(p.x - lv.island.x, p.z - lv.island.z) <= lv.island.r,
        `${lv.id}: pillar at (${p.x},${p.z}) floats off the island`);
      const corner = Math.hypot(Math.abs(p.x - lv.island.x) + p.hw + 0.17, Math.abs(p.z - lv.island.z) + p.hd + 0.17);
      assert.ok(corner <= lv.island.r - 0.45,
        `${lv.id}: pillar corner ${corner.toFixed(2)} clips the rim curb (limit ${(lv.island.r - 0.45).toFixed(2)})`);
    }
    // decks (one-way platforms): stand on solid ground, never intersect a pillar box, stay jumpable
    // from the floor (apex ~1.8u — heights must NOT ride the ×1.5 arena scale), and spawns keep clear
    for (const d of lv.decks ?? []) {
      assert.ok(Math.hypot(d.x - lv.island.x, d.z - lv.island.z) <= lv.island.r,
        `${lv.id}: deck at (${d.x},${d.z}) floats off the island`);
      assert.ok(d.h <= 1.6, `${lv.id}: deck h=${d.h} exceeds jump reach (apex ~1.8u)`);
      for (const p of lv.pillars) {
        const ox = Math.abs(d.x - p.x) < d.hw + p.hw; // both axes overlap = boxes intersect
        const oz = Math.abs(d.z - p.z) < d.hd + p.hd;
        assert.ok(!(ox && oz), `${lv.id}: deck intersects the pillar at (${p.x},${p.z})`);
      }
      for (const [sx, sz] of lv.spawns) {
        const dx = Math.max(Math.abs(sx - d.x) - d.hw, 0);
        const dz = Math.max(Math.abs(sz - d.z) - d.hd, 0);
        assert.ok(Math.hypot(dx, dz) > PLAYER_R + 0.1, `${lv.id}: spawn (${sx},${sz}) sits on a deck`);
      }
    }
    // pads: inside the island, clear of cover and decks (a pad you can't step onto is decoration),
    // and far from every spawn slot — nobody launches at round start
    for (const p of lv.pads ?? []) {
      assert.ok(Math.hypot(p.x - lv.island.x, p.z - lv.island.z) <= lv.island.r - 1,
        `${lv.id}: pad at (${p.x},${p.z}) hangs off the island`);
      for (const box of [...lv.pillars.map((q) => ({ x: q.x, z: q.z, hw: q.hw, hd: q.hd })), ...(lv.decks ?? []).map((d) => ({ x: d.x, z: d.z, hw: d.hw, hd: d.hd }))]) {
        const dx = Math.max(Math.abs(p.x - box.x) - box.hw, 0);
        const dz = Math.max(Math.abs(p.z - box.z) - box.hd, 0);
        assert.ok(Math.hypot(dx, dz) >= p.r + 0.8, `${lv.id}: pad overlaps cover at (${box.x},${box.z})`);
      }
      for (const [sx, sz] of lv.spawns) {
        assert.ok(Math.hypot(sx - p.x, sz - p.z) >= p.r + 2, `${lv.id}: pad (${p.x},${p.z}) sits on spawn slot (${sx},${sz})`);
      }
    }
  }
});

// REQ-005 texture-variation guard: every arena carries a real palette (four #rrggbb filter tints the
// scene multiplies over the baked maps) and is listed in PALETTES — a level that silently falls back
// to white breaks the "each round looks different" promise the rotation makes. Also pins the rotation
// pool size: "advance to the next arena" is only meaningful with more than one arena to advance to.
test('every arena carries a valid texture palette', async () => {
  const { LEVELS, PALETTES } = await import('../games/rounds3d/scripts/levels.js');
  const hex = /^#[0-9a-fA-F]{6}$/;
  assert.ok(LEVELS.length >= 2, `need >= 2 arenas for rotation to mean anything (got ${LEVELS.length})`);
  for (const lv of LEVELS) {
    assert.ok(lv.palette, `${lv.id}: missing palette`);
    for (const key of ['grass', 'sat', 'stone', 'rock']) {
      assert.ok(hex.test(lv.palette[key] ?? ''), `${lv.id}: palette.${key} is not a #rrggbb tint`);
    }
    assert.ok(PALETTES[lv.id], `${lv.id}: not listed in PALETTES — add its biome tint so it doesn't fall back to white`);
  }
});

// Art coverage guard: every card must name a real glyph and a real hue — a typo falls back to the
// rune silently, and two cards rendering the identical face is the art-layer version of a dead card.
test('every card has real art coverage', async () => {
  const { ART, HUES, ICONS, cardArt, cardChip } = await import('../games/rounds3d/scripts/card_face.js');
  for (const c of CARD_POOL) {
    const a = ART[c.id];
    assert.ok(a, `card ${c.id} has no art entry`);
    assert.ok(ICONS[a.icon], `card ${c.id} names unknown glyph "${a.icon}"`);
    assert.ok(Object.values(HUES).includes(a.hue), `card ${c.id} names unknown hue "${a.hue}"`);
  }
  // render smoke: faces and chips carry a path and a colour, never an empty box
  const face = cardArt('fastball');
  assert.match(face, /<path d="[^"]+"/);
  assert.match(face, /stroke="#/);
  assert.match(cardChip('runeless-card-name'), /<path/); // unknown ids degrade to the rune, not a hole
});

// Sound discipline guard (author report 2026-12-16: "blooy and harsh", death "crazy loud").
// The table is measured offline with ZzFX.buildSamples — combat sounds are tight pitch-down
// transients, die is the quietest kill sound. What this test pins structurally: every entry stays
// normalized (nothing un-scaled can sneak back in) and no combat sound keeps a long upward slide,
// which is exactly the mechanism that produced the bloom (frequency += slide rises while playing).
test('sound table stays normalized and bloom-free', async () => {
  const { sounds } = await import('../games/rounds3d/game.js');
  const { soundTableProblems } = await import('../games/rounds3d/vendor/features/sounds/index.js');
  // warnAbove 0.6: param0 above that at the game's play volumes (~0.5) is unnormalized territory
  assert.deepEqual(soundTableProblems(sounds, 0.6), []);
  // REQ-032: the table mixes two layers — ZzFX arrays (param0 lint below) and earshot-rendered
  // file paths (LUFS-normalized renders; levels are playtest-tuned, param0 does not apply).
  // The structural lint only speaks ZzFX; file entries get their own existence gate underneath.
  const zz = (name) => (Array.isArray(sounds[name]) ? sounds[name] : null);
  const combat = ['shoot', 'hit', 'die', 'boom', 'block', 'catch', 'reload', 'tick'].filter((n) => zz(n));
  for (const name of combat) {
    const p = zz(name);
    // slide (param 8) must never be positive: that is the rising chirp that read as "bloomy"
    assert.ok(!(p[8] > 0), `sounds.${name} has a positive slide (${p[8]}) — rising chirp, the bloom mechanism`);
    // deltaSlide (param 9) likewise
    assert.ok(!(p[9] > 0), `sounds.${name} has a positive deltaSlide (${p[9]}) — accelerating chirp`);
  }
  // die stays deliberately quieter than every remaining loud ZzFX combat sound (it also plays at a
  // lower call volume; both layers normalize together) — except tick, the deliberate wall-click
  // floor below it. After REQ-032 moved combat to renders, the loud-array set may be empty; the
  // comparison stays meaningful for whatever ZzFX arrays remain.
  const loud = combat.filter((n) => n !== 'die' && n !== 'tick');
  if (loud.length) {
    assert.ok(sounds.die[0] < Math.min(...loud.map((n) => zz(n)[0])),
      'sounds.die must stay the quietest loud combat sound');
  }
  // and the impact click stays quieter still: ricochets fire it per bounce under autofire
  assert.ok(sounds.tick[0] < sounds.die[0], 'sounds.tick must sit below die — it is per-bounce');
  // REQ-032: every file-path entry must resolve to a real asset under games/rounds3d/ — a typo or
  // a missing copy fails here, not as a silent console.warn at boot (the engine degrades softly).
  const fileEntries = Object.entries(sounds).filter(([, v]) => typeof v === 'string');
  assert.ok(fileEntries.length >= 18, 'the earshot render set should be wired into the table');
  for (const [name, v] of fileEntries) {
    assert.ok(existsSync(fileURLToPath(new URL(`../games/rounds3d/${v}`, import.meta.url))),
      `sounds.${name} points at a missing file: ${v}`);
  }
});

// Verticality lane: deck landings are one-way physics — jump up through, catch when falling from
// above, walk the seam, drop off the edge. Pads launch a grounded player straight up. The authority
// runs this per tick; the sim itself is browser-bound, so these pin the pure resolution functions.
test('deck landings are one-way and pads fire on contact', async () => {
  const L = await import('../games/rounds3d/scripts/level.js');
  const { LEVELS } = await import('../games/rounds3d/scripts/levels.js');
  const lv = LEVELS[0]; // ring — level.js starts on it and nothing in the suite swaps it
  const dA = lv.decks[0]; // lower step of the east stair-up (h 0.7)
  const pad = lv.pads[0];

  // falling from above onto the deck: caught at its top
  assert.equal(L.snapGround(dA.x, dA.z, 2.0, 0.5), dA.h, 'falling onto a deck lands on its top');
  // rising through it: passes freely (one-way)
  assert.equal(L.snapGround(dA.x, dA.z, 0.1, 0.9), null, 'jumping up through a deck must not catch');
  // walking the seam: standing height re-snaps every tick
  assert.equal(L.snapGround(dA.x, dA.z, dA.h, dA.h - 0.4), dA.h, 'standing on a deck keeps footing');
  // stepping off the edge over solid ground: airborne (island plane only catches y <= 0)
  const offX = dA.x + dA.hw + L.PLAYER_R + 1;
  assert.ok(L.onIsland(offX, dA.z), 'test point must stay on the island');
  assert.equal(L.snapGround(offX, dA.z, dA.h, 0.5), null, 'walking off a deck is a fall, not a snap');
  // the island plane still works underneath everything
  assert.equal(L.snapGround(offX, dA.z, 1.0, -0.2), 0, 'the ground plane catches normal falls');

  // pads: contact on their surface plane fires; wrong height does not (you fly over your own pad)
  assert.ok(L.padAt(pad.x, pad.z, 0) === pad, 'grounded contact triggers the pad');
  assert.equal(L.padAt(pad.x, pad.z, 3), null, 'airborne over a pad does not trigger it');
  assert.ok(L.PAD_V > L.JUMP_V, 'a pad must launch higher than a jump');
  // apex math: v²/2g clears every deck in the game with room to steer
  const apex = (L.PAD_V * L.PAD_V) / (2 * Math.abs(L.GRAV));
  for (const l of LEVELS) for (const d of l.decks ?? []) {
    assert.ok(apex > d.h + 1, `${l.id}: pad apex ${apex.toFixed(1)} cannot reach deck h=${d.h}`);
  }
});

// BUG-006 lane: pillar tops are landable. Same one-way contract as decks — rise past the top
// plane and nothing catches, fall onto it from above and it catches, standing keeps footing,
// stepping off is a fall. (The original grammar said "never walkable on top"; the author
// overrode that 2026-12-17 — jump on them.)
test('pillar tops catch falls like decks (BUG-006)', async () => {
  const L = await import('../games/rounds3d/scripts/level.js');
  const { LEVELS } = await import('../games/rounds3d/scripts/levels.js');
  const lv = LEVELS[0]; // ring
  const p = lv.pillars[0];

  // falling from above onto the top: caught at p.h
  assert.equal(L.snapGround(p.x, p.z, p.h + 1.0, p.h - 0.2), p.h,
    'falling onto a pillar top lands on it');
  // rising through the top plane: passes freely (one-way, same as decks)
  assert.equal(L.snapGround(p.x, p.z, p.h - 0.5, p.h + 0.3), null,
    'rising past a pillar top must not catch');
  // standing on top: re-snaps every tick like a deck
  assert.equal(L.snapGround(p.x, p.z, p.h, p.h - 0.4), p.h,
    'standing on a pillar top keeps footing');
  // stepping off the top over the island: a fall, not a snap
  const offX = p.x + p.hw + L.PLAYER_R + 1;
  assert.ok(L.onIsland(offX, p.z), 'test point must stay on the island');
  assert.equal(L.snapGround(offX, p.z, p.h, p.h - 0.2), null,
    'walking off a pillar top is a fall');
});

// BUG-007 lane: box SIDES are solid walls. A grounded or falling player is pushed out of any
// pillar/deck box they overlap below its top; a RISING player passes through the side — that is
// the one-way contract that keeps stair hops and jump-up-throughs alive (rise through the side
// zone, catch the top on the way down). Bullets keep their own rule: they bounce off pillar
// sides but only when their flight actually overlaps the box vertically (low cover stays honest
// cover once the level pass adds short pillars).
test('box sides are solid: grounded/falling blocked, rising passes (BUG-007)', async () => {
  const L = await import('../games/rounds3d/scripts/level.js');
  const { LEVELS } = await import('../games/rounds3d/scripts/levels.js');
  const lv = LEVELS[0]; // ring
  const d = lv.decks[0]; // east stair lower step: h 0.7
  const p = lv.pillars[0];
  const R = L.PLAYER_R;

  const insideDeck = [d.x, d.z]; // dead center of the box footprint
  // overlap test: the circle overlaps the box only when it penetrates on BOTH axes
  const overlap = (px, pz, b) => Math.min(b.hw + R - Math.abs(px - b.x), b.hd + R - Math.abs(pz - b.z));
  // grounded walk-in: pushed out of the box, never overlapping it
  const [wx, wz] = L.resolveSolids(insideDeck[0], insideDeck[1], R, 0, 0);
  assert.ok(overlap(wx, wz, d) <= 1e-6,
    `grounded player walked through the deck side (overlap ${overlap(wx, wz, d).toFixed(3)})`);
  // falling alongside the wall below the top: pushed out too
  const [fx, fz] = L.resolveSolids(insideDeck[0], insideDeck[1], R, d.h - 0.3, -4);
  assert.ok(overlap(fx, fz, d) <= 1e-6, 'falling player clipped through the deck side');
  // rising: passes through the side zone untouched (stair-hop / jump-through contract)
  const [rx, rz] = L.resolveSolids(insideDeck[0], insideDeck[1], R, d.h * 0.5, 3);
  assert.equal(rx, insideDeck[0], 'rising player must not be pushed by the deck side');
  assert.equal(rz, insideDeck[1], 'rising player must not be pushed by the deck side');
  // standing ON the top: no push — you walk across it
  const [sx, sz] = L.resolveSolids(insideDeck[0], insideDeck[1], R, d.h, 0);
  assert.equal(sx, insideDeck[0], 'standing on a deck top must not be pushed off');
  assert.equal(sz, insideDeck[1], 'standing on a deck top must not be pushed off');

  // pillars are SOLID walls — sides push out even for a RISING player. BUG-009 overrides
  // BUG-007's one-way-tops here: a 4.5u pillar top is out of jump reach (apex ≈ 1.8u), so letting
  // a rising player pass through the side just dropped them inside the box and the landing
  // push-out teleported them back out ("clip into walls and columns"). Tops still catch falls.
  const [px2, pz2] = L.resolveSolids(p.x, p.z, R, 0, 0);
  assert.ok(overlap(px2, pz2, p) <= 1e-6, 'grounded player walked through the pillar side');
  const [prx, prz] = L.resolveSolids(p.x, p.z, R, p.h - 0.2, 5);
  assert.ok(overlap(prx, prz, p) <= 1e-6,
    `rising player clipped into the pillar side (BUG-009): overlap ${overlap(prx, prz, p).toFixed(3)}`);
  const [ptx, ptx2] = L.resolveSolids(p.x, p.z, R, p.h, 0);
  assert.equal(ptx, p.x, 'standing on a pillar top must not be pushed off');
  assert.equal(ptx2, p.z, 'standing on a pillar top must not be pushed off');
});

test('stair hops survive solid sides: rise from tier one onto tier two (BUG-007)', async () => {
  const L = await import('../games/rounds3d/scripts/level.js');
  const { LEVELS } = await import('../games/rounds3d/scripts/levels.js');
  const lv = LEVELS[0]; // ring east stair: tier h 0.7 then h 1.4
  const [t1, t2] = lv.decks;
  assert.ok(t2.h > t1.h, 'test needs a rising stair pair');
  // mid-hop: feet between the tiers, rising — the upper tier's side must not shove them back
  const [x, z] = L.resolveSolids(t2.x, t2.z, L.PLAYER_R, (t1.h + t2.h) / 2, 4);
  assert.equal(x, t2.x, 'a rising hop must pass through the upper tier side zone');
  assert.equal(z, t2.z, 'a rising hop must pass through the upper tier side zone');
  // and the landing side: falling back down onto tier two from above still lands (snapGround)
  assert.equal(L.snapGround(t2.x, t2.z, t2.h + 0.4, t2.h - 0.2), t2.h,
    'the hop must be catchable on the way down');
});

test('bullets bounce off pillar sides only when their flight overlaps the box (BUG-006 prep)', async () => {
  const L = await import('../games/rounds3d/scripts/level.js');
  const { LEVELS } = await import('../games/rounds3d/scripts/levels.js');
  const lv = LEVELS[0];
  const p = lv.pillars[0];
  const r = 0.22; // WEAPON.radius
  // gun-height flight: bounces (unchanged behaviour for every current pillar)
  assert.ok(L.pillarNormal(p.x, p.z, r, L.GUN_Y), 'low flight still ricochets off pillar sides');
  // a shot flying clear over the top passes — this is what makes short pillars honest cover
  assert.equal(L.pillarNormal(p.x, p.z, r, p.h + r + 0.1), null,
    'flight above the pillar top must not ricochet');
  // straddling the top edge still bounces (sphere bottom below the top)
  assert.ok(L.pillarNormal(p.x, p.z, r, p.h + r * 0.5), 'straddling the top still ricochets');
  // default y keeps the old two-dimensional semantics for any caller that omits it
  assert.ok(L.pillarNormal(p.x, p.z, r), 'omitting y defaults to ground-level flight');
});

test('solidExit: every solid face reflects, one contact spends one bounce (BUG-024)', async () => {
  const L = await import('../games/rounds3d/scripts/level.js');
  const { LEVELS } = await import('../games/rounds3d/scripts/levels.js');
  const lv = LEVELS[0]; // ring: pillars + deck stairs
  const r = 0.22; // WEAPON.radius
  const p = lv.pillars[0];

  // 1. Pillar side hit at gun height: horizontal face, exit stands clear of the side, and the
  //    face + push direction agree with the long-standing pillarNormal (same min-penetration axis).
  const nrm = L.pillarNormal(p.x - (p.hw + r - 0.1), p.z, r, L.GUN_Y);
  const hit = L.solidExit(p.x - (p.hw + r - 0.1), L.GUN_Y, p.z, r);
  assert.ok(hit, 'gun-height side flight must collide');
  assert.equal(hit.kind, 'pillar');
  assert.equal(hit.axis, nrm[0] !== 0 ? 0 : 2, 'solidExit must agree with pillarNormal on the face');
  assert.equal(hit.sign, nrm[0] !== 0 ? nrm[0] : nrm[1], '...and on the push direction');
  assert.ok(Math.abs(hit.x - p.x) >= p.hw + r || Math.abs(hit.z - p.z) >= p.hd + r,
    'the exit point must stand the round clear of the box');

  // 2. One contact, one bounce: after the push-out the very next overlap test is clean — the
  //    old flip-without-push-out re-fired inside the box every substep and burned every bounce
  //    there ("sometimes doesn't bounce on hit").
  assert.equal(L.solidExit(hit.x, hit.y, hit.z, r), null,
    'a round pushed to its exit point must not re-collide with the same box');

  // 3. Deck TOP hit (descending round, centred over the deck): the VERTICAL face wins — the
  //    round bounces UP off the platform instead of being shoved out through its side.
  const d = lv.decks[0];
  const top = L.solidExit(d.x, d.h + r - 0.05, d.z, r);
  assert.ok(top, 'a descending round must meet the deck top');
  assert.equal(top.kind, 'deck');
  assert.equal(top.axis, 1, 'deck tops reflect vertically');
  assert.equal(top.sign, 1, '...upward');
  assert.ok(top.y >= d.h + r, 'the exit stands the round above the surface');

  // 4. Deck SIDE hit — author scope call: "anything that looks like a solid surface, including
  //    deck sides should stop bullets". Decks block rounds now; the one-way grammar is for players.
  const side = L.solidExit(d.x - (d.hw + r - 0.1), d.h * 0.5, d.z, r);
  assert.ok(side, 'deck sides must stop bullets');
  assert.equal(side.kind, 'deck');
  assert.notEqual(side.axis, 1, 'a side hit reflects horizontally, not vertically');

  // 5. Flights that clear the box pass: a round whose sphere is above the top never collides —
  //    short cover stays honest for lobbed shots (BUG-006 prep).
  assert.equal(L.solidExit(d.x, d.h + r + 0.2, d.z, r), null,
    'a round flying clear over a deck must pass');
  assert.equal(L.solidExit(p.x, p.h + r + 0.1, p.z, r), null,
    'a round flying clear over a pillar must pass');
});

test('friendlyFireHit: the shooter is a target once the round arms (REQ-046)', async () => {
  const { friendlyFireHit, FF_ARM_T } = await import('../games/rounds3d/scripts/level.js');

  // The shooter is protected ONLY while the round is still arming — the single friendly-fire
  // exception the author asked for ("a split second after they shoot").
  const shot = { o: 0, armUntil: FF_ARM_T }; // fired at simT 0, arms at FF_ARM_T
  assert.equal(friendlyFireHit(shot, 0, 0.05), false, 'the shooter is spared while the round is arming');
  assert.equal(friendlyFireHit(shot, 0, FF_ARM_T), true, 'the shooter becomes a target the instant the window closes');
  assert.equal(friendlyFireHit(shot, 0, 1.5), true, 'a bounced round is a hazard to its shooter — friendly fire on');

  // Everybody else is fair game at any time — arming never protects a NON-owner.
  assert.equal(friendlyFireHit(shot, 1, 0.0), true, 'an enemy is hit even mid-arming');
  assert.equal(friendlyFireHit(shot, 2, 0.19), true, 'another player is hit mid-arming too');

  // No arming info (undefined armUntil) degrades to "friendly fire on" — never a free pass to the owner.
  assert.equal(friendlyFireHit({ o: 0 }, 0, 0), true, 'a round with no arming data can hit its shooter');

  // The contract is a pure function of (owner match, arming state) — exhaustive over the cases.
  for (const o of [0, 1]) {
    for (const armUntil of [undefined, 0, FF_ARM_T]) {
      for (const target of [0, 1]) {
        const b = { o, armUntil };
        const spared = target === o && 0.1 < (armUntil ?? 0); // owner AND still arming at simT 0.1
        assert.equal(friendlyFireHit(b, target, 0.1), !spared,
          `o=${o} armUntil=${armUntil} target=${target}: hit iff NOT (owner && still arming)`);
      }
    }
  }
});

test('surfaceContact: explosive rounds bounce AND detonate — ricoche is not eaten (BUG-026)', async () => {
  const { surfaceContact } = await import('../games/rounds3d/scripts/level.js');

  // The bug itself: an explosive round WITH bounces left must bounce, not just detonate-and-die.
  // Before the fix `if (b.ex)` short-circuited ahead of the bounce path, so Ricochet/Targetbounce
  // did nothing for an explosive build ("explosive is eating ricoche").
  const bombBouncing = surfaceContact(true, 2);
  assert.equal(bombBouncing.boom, true, 'an explosive round detonates on contact');
  assert.equal(bombBouncing.bounce, true, '…and it bounces while it has bounces left (the fix)');
  assert.equal(bombBouncing.dies, false, '…and it keeps flying — this is not its last contact');

  // Explosive with no bounces: the detonation is final — it still booms, and it dies.
  const bombFinal = surfaceContact(true, 0);
  assert.equal(bombFinal.boom, true, 'the final blast still detonates');
  assert.equal(bombFinal.bounce, false, 'no bounces left — nothing to reflect off');
  assert.equal(bombFinal.dies, true, 'the final blast ends the round');

  // Normal rounds are unchanged: bounce if they can, else pop (no boom either way).
  assert.deepEqual(surfaceContact(false, 1), { boom: false, bounce: true, dies: false },
    'a normal round bounces silently');
  assert.deepEqual(surfaceContact(false, 0), { boom: false, bounce: false, dies: true },
    'a normal round with no bounces pops');

  // The contract is exhaustive: every (explosive?, bounces) pair gets exactly one fate.
  for (const ex of [true, false]) {
    for (const b of [0, 1, 3]) {
      const sc = surfaceContact(ex, b);
      assert.equal(sc.boom, ex, 'boom is exactly the explosive flag');
      assert.equal(sc.bounce, b > 0, 'bounce is exactly "bounces remain"');
      assert.equal(sc.dies, !sc.bounce, 'dies is exactly the complement of bounce');
    }
  }
});

test('the render delay stays in the smooth window around the snapshot rate (REQ-009)', async () => {
  const L = await import('../games/rounds3d/scripts/level.js');
  // The interp buffer must hold ~1.2–2 snapshot intervals of depth: below that a single late
  // packet underruns the buffer (visible stall/step), above it every remote body (and your own
  // when you're the client) renders that much further behind the authority — the "brutal lag"
  // the author felt at 0.08 s / 20 Hz. Pin the RELATIONSHIP, not just the numbers, so future
  // rate changes re-validate the pair instead of silently re-introducing the lag or the stutter.
  const intervals = L.INTERP_DELAY * L.SNAP_HZ;
  assert.ok(intervals >= 1.2 && intervals <= 2.0,
    `INTERP_DELAY ${L.INTERP_DELAY}s at ${L.SNAP_HZ}Hz = ${intervals.toFixed(2)} intervals — outside the smooth window [1.2, 2.0]`);
  // and the action-game floor: snapshots at least every 33 ms so the arrival step stays small
  assert.ok(L.SNAP_HZ >= 30, `SNAP_HZ ${L.SNAP_HZ} is below the action floor the author set (REQ-009)`);
  // inputs are cheap (~80 B messages): the quantization floor stays at 60 Hz (REQ-009 part 2)
  assert.ok(L.INPUT_HZ >= 60, `INPUT_HZ ${L.INPUT_HZ} quantizes client input coarser than the action floor`);
});

// ---- character roster (select screen) -------------------------------------------------------------------------
// The roster is pure data + sanitisation (the cosmetics.js discipline): a bad id on the wire or in
// localStorage must degrade to the default, never throw, and never touch the sim. The clip-coverage
// test parses the library as text because it imports three (browser-side); a state machine that
// references a clip name that doesn't exist would silently no-op in a live match.

import { CHARACTERS, DEFAULT_CHAR, sanitizeChar, charById } from '../games/rounds3d/scripts/characters.js';
import { PLAYER_H } from '../games/rounds3d/scripts/level.js';
import { readFileSync, existsSync } from 'node:fs';

test('sanitizeChar reduces untrusted input to a roster id', () => {
  for (const c of CHARACTERS) assert.equal(sanitizeChar(c.id), c.id);
  assert.equal(sanitizeChar('nobody'), DEFAULT_CHAR, 'unknown id falls back');
  assert.equal(sanitizeChar(''), DEFAULT_CHAR);
  assert.equal(sanitizeChar(null), DEFAULT_CHAR);
  assert.equal(sanitizeChar(undefined), DEFAULT_CHAR);
  assert.equal(sanitizeChar(42), DEFAULT_CHAR);
  assert.equal(sanitizeChar({ toString: () => 'kite' }), DEFAULT_CHAR, 'objects never coerce through');
});

test('the roster is complete, unique, and every entry can build', () => {
  const ids = new Set(CHARACTERS.map((c) => c.id));
  assert.equal(ids.size, CHARACTERS.length, 'ids must be unique');
  assert.ok(ids.has(DEFAULT_CHAR), 'the default must be a roster entry');
  assert.equal(CHARACTERS.filter((c) => c.kind === 'noodle').length, 1, 'exactly one procedural character');
  assert.equal(CHARACTERS.filter((c) => c.kind === 'rigged').length, 6, 'six rigged characters');
  for (const c of CHARACTERS) {
    assert.ok(c.name && c.emoji && c.blurb, `${c.id}: card fields`);
    assert.equal(typeof c.load, 'function', `${c.id}: load thunk`);
    assert.equal(charById(c.id).id, c.id);
  }
  assert.equal(charById('garbage').id, DEFAULT_CHAR, 'charById sanitises too');
});

test('every roster asset file exists on disk', () => {
  // the load thunks are relative to scripts/; check the same paths the bundler would walk
  const root = new URL('../games/rounds3d/', import.meta.url);
  const files = [
    'assets/noodle.asset.js',
    'assets/spacechad.asset.js',
    'assets/spacechad.clips.js',
    'assets/import/raver-rest-pose-rigged.asset.js',
    'assets/import/beefytommy-rest-pose-rigged.asset.js',
    'assets/import/coolduck-rest-pose-rigged.asset.js',
    'assets/import/kite-rest-pose-rigged.asset.js',
    'assets/import/austrim0.asset.js',
    'assets/import/austrim0.clips.js',
  ];
  for (const f of files) assert.ok(existsSync(new URL(f, root)), `missing asset: ${f}`);
});

test('the combat state machine only references clips the library has', () => {
  const src = readFileSync(new URL('../games/rounds3d/assets/spacechad.clips.js', import.meta.url), 'utf8');
  const lib = new Set([...src.matchAll(/\{"name":"([^"]+)","d":/g)].map((m) => m[1]));
  assert.ok(lib.size >= 84, `expected the full SpaceChad bank, got ${lib.size}`);
  // every name rigged_avatar.js drives — a typo here is a silent no-op state in a live match
  const used = [
    'pistol_idle_loop_fit', 'jog_fwd_loop_fit', 'jump_start_fit', 'jump_loop_fit', 'jump_land_fit',
    'pistol_shoot_fit', 'pistol_reload_fit', 'idle_shield_loop_fit', 'hit_chest_fit',
    'death01_fit', 'dance_loop_fit', 'idle_talking_loop_fit',
  ];
  for (const name of used) assert.ok(lib.has(name), `state machine references missing clip: ${name}`);
});

test('the ActionForge bank carries the directional locomotion clips the rig aliases (BUG-018)', () => {
  // the merged bank aliases these state names onto ActionForge clips (rigged_avatar.js AF_ALIAS);
  // a clip name missing from the pack is a silent no-op state, so pin the contract at the data level
  const src = readFileSync(new URL('../games/rounds3d/assets/import/austrim0.clips.js', import.meta.url), 'utf8');
  const af = new Set([...src.matchAll(/\{"name":"([^"]+)","d":/g)].map((m) => m[1]));
  const aliased = [
    'pistol idle_fit', 'pistol run_fit', 'pistol jump_fit_2',
    'pistol run backward_fit', 'pistol strafe_fit', 'pistol strafe_fit_2',
  ];
  for (const name of aliased) assert.ok(af.has(name), `AF bank missing aliased clip: ${name}`);
});

test('height normalisation lands every character at PLAYER_H', () => {
  // the build measures the rest-pose box and scales an inner group: s = PLAYER_H / h, feet pinned
  // to y=0. Pure math here — the probe screenshot proves the meshes; this pins the contract.
  for (const raw of [1.2, 1.6, 2.3, 0.9]) {
    const s = PLAYER_H / raw;
    const top = raw * s; // head after scaling, feet at 0
    assert.ok(Math.abs(top - PLAYER_H) < 1e-9, `raw ${raw} must top out at ${PLAYER_H}`);
  }
});

test('REQ-015: padAimDistance maps stick magnitude onto [PAD_AIM_MIN, PAD_AIM_MAX]', () => {
  // endpoints: a light push aims close, a full push aims far
  assert.equal(padAimDistance(0), PAD_AIM_MIN);
  assert.equal(padAimDistance(1), PAD_AIM_MAX);
  // linear midpoint
  assert.equal(padAimDistance(0.5), (PAD_AIM_MIN + PAD_AIM_MAX) / 2);
  // monotonic: more deflection never aims closer
  let prev = -Infinity;
  for (let m = 0; m <= 1.0001; m += 0.1) {
    const d = padAimDistance(m);
    assert.ok(d >= prev, `distance must not decrease as magnitude grows (m=${m})`);
    prev = d;
  }
  // clamped + garbage-safe: out-of-range and non-finite mags stay inside the band
  for (const bad of [-5, 3, NaN, Infinity, undefined, null]) {
    const d = padAimDistance(bad);
    assert.ok(d >= PAD_AIM_MIN && d <= PAD_AIM_MAX, `padAimDistance(${bad}) = ${d} must stay in [${PAD_AIM_MIN}, ${PAD_AIM_MAX}]`);
  }
  // the old fixed 8u must remain reachable mid-deflection (the change widens range, not replaces feel)
  assert.ok(PAD_AIM_MIN < 8 && 8 < PAD_AIM_MAX, 'the old fixed 8u range must stay reachable mid-deflection');
});

// REQ-014 follow-up (author playtest: "left is right, back is forward in third person"): OTS
// movement rides otsYaw + PI — the OTS rig looks along +[sin,cos] while iso looks along -[sin,cos].
// This gate pins screen-up W onto the OTS camera's FORWARD (not its negation), so "back is
// forward" can never regress.
test('REQ-014: moveBasis maps W onto the OTS camera forward (otsYaw + PI basis)', () => {
  for (const yaw of [0, 0.7, -2.1, Math.PI]) {
    const az = yaw + Math.PI; // the basis _screenToWorld passes in OTS
    const W = moveBasis(0, 1, az);  // screen-up = forward
    const S = moveBasis(0, -1, az); // screen-down = back
    const fx = Math.sin(yaw), fz = Math.cos(yaw); // the OTS camera's forward
    assert.ok(Math.abs(W[0] - fx) < 1e-9 && Math.abs(W[1] - fz) < 1e-9,
      `W must move along the camera forward [${fx.toFixed(3)}, ${fz.toFixed(3)}] at yaw=${yaw}, got [${W[0].toFixed(3)}, ${W[1].toFixed(3)}]`);
    assert.ok(Math.abs(S[0] + fx) < 1e-9 && Math.abs(S[1] + fz) < 1e-9, `S must move back at yaw=${yaw}`);
    // the regression itself: W must NOT be the negated forward ("back is forward")
    assert.ok(!(Math.abs(W[0] + fx) < 1e-9 && Math.abs(W[1] + fz) < 1e-9), `W must not be backward at yaw=${yaw}`);
  }
});

// Sanity: iso (camAz verbatim) and OTS (otsYaw + PI) look along OPPOSITE horizontals — the sign
// flip that forces the +PI offset. If someone "simplifies" the OTS basis to bare otsYaw, this and
// the in-game controls invert together.
test('REQ-014: iso (camAz verbatim) and OTS (otsYaw + PI) look along opposite horizontals', () => {
  const yaw = 0.9;
  const isoW = moveBasis(0, 1, yaw);           // iso passes camAz verbatim
  const otsW = moveBasis(0, 1, yaw + Math.PI); // OTS passes otsYaw + PI
  assert.ok(Math.abs(isoW[0] + Math.sin(yaw)) < 1e-9 && Math.abs(isoW[1] + Math.cos(yaw)) < 1e-9, 'iso W = -[sin,cos]');
  assert.ok(Math.abs(otsW[0] - Math.sin(yaw)) < 1e-9 && Math.abs(otsW[1] - Math.cos(yaw)) < 1e-9, 'OTS W = +[sin,cos]');
});

// ---- REQ-028: poison delivers the round's damage as a drip (vanilla Landfall shape) ----
// The pool must drain linearly and land on zero exactly at the deadline: no waste (every point
// reaches hp before expiry), no zombie pool, and a fresh hit re-phases the drain without dropping
// damage. The old fixed-rate POISON_DPS tick could strand pool or over-deliver; these pin the new
// contract the sim's tick loop relies on.

test('REQ-028: poison pool drains fully by the deadline — zero waste, zero zombie pool', () => {
  const deadline = 100 + POISON_TIME;
  let pool = 80, hp = 0, now = 100;
  const dt = 1 / 60;
  while (now < deadline) {
    const r = poisonTick(pool, deadline, now, dt);
    hp += r.hp; pool -= r.hp; now += dt;
  }
  assert.ok(Math.abs(hp - 80) < 1e-6, `delivered ${hp} vs 80 — poison must deliver its whole pool`);
  assert.ok(pool < 1e-6, `zombie pool ${pool} left after the deadline`);
});

test('REQ-028: a fresh hit mid-window re-phases the drain — total delivered stays the sum', () => {
  let pool = 0, hp = 0, now = 100, deadline = -1;
  const hit = (t) => { pool += 80; deadline = Math.max(deadline, t + POISON_TIME); };
  const dt = 1 / 60;
  hit(100); // first round lands
  while (now < 101) { const r = poisonTick(pool, deadline, now, dt); hp += r.hp; pool -= r.hp; now += dt; }
  hit(now); // second round lands 1s in — its 80 joins the pool, the window extends
  while (now < deadline) { const r = poisonTick(pool, deadline, now, dt); hp += r.hp; pool -= r.hp; now += dt; }
  assert.ok(Math.abs(hp - 160) < 1e-6, `delivered ${hp} vs 160 — re-phasing must not drop damage`);
  assert.ok(pool < 1e-6, `zombie pool ${pool} left after the extended deadline`);
});

test('REQ-028: a dt that overshoots the deadline clamps to the pool — hp never over-delivers', () => {
  const r = poisonTick(80, 104, 103.99, 1); // 1s step across a 0.01s window
  assert.ok(Math.abs(r.hp - 80) < 1e-9 && r.pool === 0, `overshoot delivered ${r.hp}, pool ${r.pool}`);
});

test('REQ-028: an expired deadline dumps the remainder — never a zombie pool', () => {
  const r = poisonTick(30, 100, 101, 1 / 60); // defensive: state corruption past the deadline
  assert.ok(Math.abs(r.hp - 30) < 1e-9 && r.pool === 0, `expired dump delivered ${r.hp}, pool ${r.pool}`);
  const z = poisonTick(0, 100, 99, 1 / 60); // empty pool ticks nothing
  assert.equal(z.hp, 0);
});
