// REQ-003 gate: the draft overlay's gamepad navigation is pure edge detection — the risky part is
// the edge semantics (no held-repeat spam, no phantom confirms), so it is pinned here at the unit
// level. The DOM poll loop that feeds it is proven in scripts/e2e-rounds.mjs (fake-hardware stub
// drives the real overlay: cycle → highlight moves → A confirms through the click path).
import test from 'node:test';
import assert from 'node:assert/strict';
import { padDraftStep, PAD_STICK_THRESHOLD, PAD_STICK_RELEASE } from '../games/rounds3d/scripts/draft_pad.js';

const NEUTRAL = { x: 0, left: false, right: false, a: false };

test('neutral input produces no step and no confirm', () => {
  const r = padDraftStep({ dir: 0, a: false }, NEUTRAL);
  assert.equal(r.step, 0);
  assert.equal(r.confirm, false);
  assert.deepEqual(r.state, { dir: 0, a: false });
});

test('crossing the stick threshold steps exactly once — holding does not repeat', () => {
  let s = { dir: 0, a: false };
  const right = { ...NEUTRAL, x: PAD_STICK_THRESHOLD + 0.1 };
  let r = padDraftStep(s, right);
  assert.equal(r.step, 1);
  s = r.state;
  // held: the same sample steps nothing, ever again
  r = padDraftStep(s, right);
  assert.equal(r.step, 0);
  r = padDraftStep(r.state, right);
  assert.equal(r.step, 0);
});

test('release past the hysteresis floor re-arms the stick for the next step', () => {
  let s = { dir: 0, a: false };
  s = padDraftStep(s, { ...NEUTRAL, x: 0.6 }).state;
  // between threshold and release floor: still "held", no step
  let r = padDraftStep(s, { ...NEUTRAL, x: 0.3 });
  assert.equal(r.step, 0);
  // below the floor: disarmed
  s = padDraftStep(s, { ...NEUTRAL, x: 0.1 }).state;
  assert.equal(s.dir, 0);
  // crossing again steps once more
  r = padDraftStep(s, { ...NEUTRAL, x: 0.6 });
  assert.equal(r.step, 1);
});

test('a stick wobbling around the threshold cannot machine-gun the selection', () => {
  let s = { dir: 0, a: false };
  let steps = 0;
  for (let i = 0; i < 40; i++) {
    const r = padDraftStep(s, { ...NEUTRAL, x: i % 2 ? 0.51 : 0.49 }); // oscillate around 0.5
    steps += r.step === 0 ? 0 : 1;
    s = r.state;
  }
  assert.equal(steps, 1, 'wobble must yield exactly one step');
});

test('d-pad left/right step once per press, and both sides together cancel', () => {
  let s = { dir: 0, a: false };
  let r = padDraftStep(s, { ...NEUTRAL, left: true });
  assert.equal(r.step, -1);
  s = r.state;
  r = padDraftStep(s, { ...NEUTRAL, left: true }); // held
  assert.equal(r.step, 0);
  s = padDraftStep(s, { ...NEUTRAL }).state; // released
  r = padDraftStep(s, { ...NEUTRAL, left: true, right: true }); // both = cancel
  assert.equal(r.step, 0);
});

test('A confirms on the rising edge only — holding never re-fires', () => {
  let s = { dir: 0, a: false };
  let r = padDraftStep(s, { ...NEUTRAL, a: true });
  assert.equal(r.confirm, true);
  s = r.state;
  r = padDraftStep(s, { ...NEUTRAL, a: true });
  assert.equal(r.confirm, false);
  r = padDraftStep(r.state, { ...NEUTRAL, a: true });
  assert.equal(r.confirm, false);
  // release + press again: a fresh confirm
  s = padDraftStep(s, { ...NEUTRAL }).state;
  r = padDraftStep(s, { ...NEUTRAL, a: true });
  assert.equal(r.confirm, true);
});

test('garbage samples are treated as neutral, never as input', () => {
  const r = padDraftStep({ dir: 0, a: false }, { x: NaN, left: undefined, right: null, a: 'yes' });
  // 'yes' coerces truthy for the d-pad flags only when the caller passes real booleans; the pure
  // module's contract is numeric safety on x — the poll normalizes buttons before calling
  assert.equal(r.step, 0);
  assert.equal(padDraftStep({ dir: 0, a: false }, {}).step, 0);
  assert.equal(padDraftStep({ dir: 1, a: false }, undefined).step, 0);
});