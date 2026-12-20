// REQ-023 gate: the death-fling solver is the authority's knock-back decision, proven browser-free.
// The vector is what every tab renders, so its DIRECTION (away from the killing blow), its UP bias,
// the boom-is-harder contract, the degenerate pops, and the "not a blow → no launch" rules are all
// pinned here. The wiring (the vector riding the additive `die` event + the actor's offset) is proven
// by the e2e `launches` counter; this gate proves the math that feeds it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deathLaunch } from '../games/rounds3d/scripts/death_launch.js';
import { LAUNCH_SHOT_V, LAUNCH_SHOT_UP, LAUNCH_BOOM_V, LAUNCH_BOOM_UP } from '../games/rounds3d/scripts/level.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `expected ${a} ≈ ${b}`);

test('shot launches AWAY from the killer along the shooter→victim line', () => {
  // killer at the origin, victim straight down +X: the knock-back must carry +X (away from the blow)
  const v = deathLaunch('shot', { x: 5, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
  assert.ok(v, 'a shot kill launches');
  near(v[0], LAUNCH_SHOT_V); // full horizontal carry on +X
  near(v[1], LAUNCH_SHOT_UP); // the upward bias
  near(v[2], 0);
  // and the reverse geometry flips the sign (victim behind the killer → carried -X)
  const w = deathLaunch('shot', { x: -5, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
  near(w[0], -LAUNCH_SHOT_V);
  near(w[1], LAUNCH_SHOT_UP);
});

test('the horizontal carry is normalised to the cause speed at ANY distance', () => {
  // a point-blank kill and a across-the-arena kill carry the same horizontal speed (direction only
  // changes with geometry) — the speed is the tuning constant, not a function of range
  const close = deathLaunch('shot', { x: 0.5, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
  const far = deathLaunch('shot', { x: 40, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
  near(Math.hypot(close[0], close[2]), LAUNCH_SHOT_V);
  near(Math.hypot(far[0], far[2]), LAUNCH_SHOT_V);
  // diagonal geometry: the XZ direction is unit-normalised, scaled by the cause speed
  const d = deathLaunch('shot', { x: -3, y: 0, z: 4 }, { x: 0, y: 0, z: 0 }); // 3-4-5 triangle
  near(d[0], (-3 / 5) * LAUNCH_SHOT_V);
  near(d[2], (4 / 5) * LAUNCH_SHOT_V);
  near(Math.hypot(d[0], d[2]), LAUNCH_SHOT_V);
});

test('boom carries harder and pops higher than a shot ("sends it skyward")', () => {
  const s = deathLaunch('shot', { x: 5, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
  const b = deathLaunch('boom', { x: 5, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
  assert.ok(LAUNCH_BOOM_V > LAUNCH_SHOT_V, 'boom horizontal carry exceeds shot');
  assert.ok(LAUNCH_BOOM_UP > LAUNCH_SHOT_UP, 'boom upward bias exceeds shot');
  near(b[0], LAUNCH_BOOM_V);
  near(b[1], LAUNCH_BOOM_UP);
  near(b[2], 0);
});

test('degenerate geometry pops straight up (self-kill / point-blank / no sideways to go)', () => {
  // killer standing ON the victim (self-kill, or a point-blank detonation): no XZ direction exists
  const self = deathLaunch('shot', { x: 2, y: 1, z: -3 }, { x: 2, y: 1, z: -3 });
  assert.deepEqual(self, [0, LAUNCH_SHOT_UP, 0]);
  const selfBoom = deathLaunch('boom', { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
  assert.deepEqual(selfBoom, [0, LAUNCH_BOOM_UP, 0]);
  // no killer on record (parry whodunnit unknown, environmental blast): same straight-up pop
  const noKiller = deathLaunch('shot', { x: 1, y: 0, z: 1 }, null);
  assert.deepEqual(noKiller, [0, LAUNCH_SHOT_UP, 0]);
});

test('a fall / poison / sudden death is not a blow — no launch', () => {
  // ring-out, poison drip and the sudden-death chip have no killing blow to knock back FROM
  assert.equal(deathLaunch('fall', { x: 0, y: -10, z: 0 }, { x: 0, y: 0, z: 0 }), null);
  assert.equal(deathLaunch('poison', { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 1 }), null);
  assert.equal(deathLaunch('sudden death', { x: 0, y: 0, z: 0 }, null), null);
  assert.equal(deathLaunch('unknown cause', { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 1 }), null);
});

test('a missing victim is safe (never throws, never invents a vector)', () => {
  assert.equal(deathLaunch('shot', null, { x: 0, y: 0, z: 0 }), null);
  assert.equal(deathLaunch('boom', undefined, null), null);
});