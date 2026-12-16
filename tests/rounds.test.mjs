// Rounds 3D pure-rules lane, no browser: card stat derivation and homing steering convergence.
// Tuning regressions here (a dead card, a turn rate too weak to ever catch a moving foe) fail in
// seconds instead of needing a live match.
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeStats } from '../games/rounds3d/scripts/cards.js';
import { angleDelta, HOMING_TURN, HOMING_TIME, WEAPON, PLAYER_R } from '../games/rounds3d/scripts/level.js';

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
  assert.equal(base.blockT, 0.35);   // a split-second window
  assert.equal(base.blockRl, 5);     // one charge per 5s — the cooldown IS the reload
  assert.equal(base.blockBank, 1);   // you spawn with one banked
});

test('battery recharges block charges on weapon reload; block cards stay pure data', () => {
  const p = computeStats(['battery']).p;
  assert.equal(p.reloadCharge, 1);
  // stacking two batteries doubles the recharge; block stat cards add/multiply their own knobs
  assert.equal(computeStats(['battery', 'battery']).p.reloadCharge, 2);
});

test('angleDelta wraps into [-π, π] and takes the short way round', () => {
  assert.ok(Math.abs(angleDelta(0, Math.PI / 2) - Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(angleDelta(0, -Math.PI / 2) + Math.PI / 2) < 1e-9);
  // crossing the ±π seam the short way is +0.2 rad, not the long way round (-6.08)
  assert.ok(Math.abs(angleDelta(Math.PI - 0.1, -(Math.PI - 0.1)) - 0.2) < 1e-9);
});

/**
 * Fly a homing bullet from (0,0) at a stationary foe at (8,5), starting `off` radians away from
 * the direct line. Same steering as _simBullets: clamped turn rate scaled by bullet speed, a
 * HOMING_TIME guidance window. Small fixed step so the run never tunnels past the hit radius.
 */
function homesInWindow(speed, off) {
  const tx = 8, tz = 5;
  const H = 1 / 240;
  let x = 0, z = 0;
  let ang = Math.atan2(tx, tz) + off;
  for (let i = 0; i < HOMING_TIME / H; i++) {
    const want = Math.atan2(tx - x, tz - z);
    const d = angleDelta(ang, want);
    const om = HOMING_TURN * (speed / WEAPON.speed); // constant turning radius across bullet cards
    ang += Math.max(-om * H, Math.min(om * H, d));
    x += Math.sin(ang) * speed * H;
    z += Math.cos(ang) * speed * H;
    if (Math.hypot(tx - x, tz - z) < PLAYER_R + WEAPON.radius) return true;
  }
  return false;
}

test('a homing bullet converges from any heading, at base and fastball speed', () => {
  for (const speed of [WEAPON.speed, WEAPON.speed * 2.5]) {
    for (const off of [-Math.PI, -Math.PI / 2, 0, Math.PI / 2, 2.6]) {
      assert.ok(homesInWindow(speed, off), `homes from ${off.toFixed(2)} rad off at speed ${speed}`);
    }
  }
});

test('the old tuning would have missed — the fix is what makes these converge', () => {
  // sanity: with a rate too weak to turn inside ~8u, the same run starts orbiting instead of hitting.
  // (Guards the test itself: if HOMING_TURN ever regresses below this bar, the tests above catch it.)
  const tx = 8, tz = 5;
  const H = 1 / 240;
  const oldRate = 3.2; // the pre-fix value at base speed
  let x = 0, z = 0;
  let ang = Math.atan2(tx, tz) + Math.PI / 2; // perpendicular start — the classic wobble case
  for (let i = 0; i < HOMING_TIME / H; i++) {
    const want = Math.atan2(tx - x, tz - z);
    const d = angleDelta(ang, want);
    ang += Math.max(-oldRate * H, Math.min(oldRate * H, d));
    x += Math.sin(ang) * WEAPON.speed * H;
    z += Math.cos(ang) * WEAPON.speed * H;
  }
  assert.ok(Math.hypot(tx - x, tz - z) > PLAYER_R + WEAPON.radius, 'the old rate must not home cleanly');
});