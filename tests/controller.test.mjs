import test from 'node:test';
import assert from 'node:assert/strict';
import { createBody, stepBody, DEFAULT_TUNING } from '../packages/features/controller/index.js';

const T = { ...DEFAULT_TUNING }; // walk 3.6, approach 18

test('velocity converges to the walk speed under exponential approach', () => {
  const body = createBody();
  for (let i = 0; i < 120; i++) stepBody(body, { move: [1, 0] }, 1 / 60, T);
  assert.ok(Math.abs(body.vx - T.walk) < 0.01, `vx drifted to ${body.vx}`);
  assert.ok(Math.abs(body.vz) < 0.01);
});

test('diagonals are normalized — never faster than one axis', () => {
  const a = createBody();
  const b = createBody();
  for (let i = 0; i < 120; i++) {
    stepBody(a, { move: [1, 0] }, 1 / 60, T);
    stepBody(b, { move: [1, 1] }, 1 / 60, T);
  }
  const la = Math.hypot(a.vx, a.vz);
  const lb = Math.hypot(b.vx, b.vz);
  assert.ok(Math.abs(la - T.walk) < 0.01);
  assert.ok(Math.abs(lb - T.walk) < 0.01, `diagonal speed ${lb} != walk ${T.walk}`);
});

test('yaw-relative input rotates the target direction', () => {
  const body = createBody();
  const yaw = Math.PI / 2; // +90°: input forward (0,1) becomes rightward (1,0)-ish in x/z
  for (let i = 0; i < 240; i++) stepBody(body, { move: [0, 1], yaw }, 1 / 60, { ...T, yawRelative: true });
  // friendslop rotation: dx = x·cos − z·sin, dz = x·sin + z·cos → (0,1) → (−1, 0)
  assert.ok(Math.abs(body.vx + T.walk) < 0.02, `vx ${body.vx}`);
  assert.ok(Math.abs(body.vz) < 0.02, `vz ${body.vz}`);
});

test('junk input is bounded to zero', () => {
  const body = createBody();
  for (let i = 0; i < 30; i++) stepBody(body, { move: [NaN, 'x'] }, 1 / 60, T);
  assert.equal(body.vx, 0);
  assert.equal(body.vz, 0);
});

test('gravity falls, lands, and jump is edge-triggered from the ground only', () => {
  const G = { ...T, gravity: 18, jumpVy: 6.5 };
  const body = createBody({ y: 0, floor: 0 });
  stepBody(body, {}, 1 / 60, G); // grounded at rest
  assert.ok(body.vy < 0 || body.y === 0);
  // jump once
  stepBody(body, { jump: true }, 1 / 60, G);
  assert.equal(body.vy, 6.5 - 18 / 60);
  // holding jump must not re-trigger mid-air
  let maxY = body.y;
  for (let i = 0; i < 30; i++) {
    stepBody(body, { jump: true }, 1 / 60, G);
    maxY = Math.max(maxY, body.y);
  }
  assert.ok(maxY > 0.5, `jump apex too low: ${maxY}`);
  // land back on the floor
  for (let i = 0; i < 120 && !body.grounded; i++) stepBody(body, { jump: false }, 1 / 60, G);
  assert.ok(body.grounded && body.y === 0);
});

test('the controller integrates x/z when the body carries them', () => {
  const body = createBody({ x: 0, z: 0 });
  for (let i = 0; i < 60; i++) stepBody(body, { move: [1, 0] }, 1 / 60, T);
  assert.ok(body.x > 3 && body.x < 3.7, `x after 1s at ~walk: ${body.x}`); // ramp-up shortens it below walk
});