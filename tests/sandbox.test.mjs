// Sandbox test-range plumbing — pure dt math and bounded sets, fully node-tested.
import test from 'node:test';
import assert from 'node:assert/strict';
import { attachSandbox } from '../packages/features/sandbox/index.js';

test('?sandbox parsing accepts the convention shapes and rejects nothing else', () => {
  const s = attachSandbox(null);
  assert.equal(s.requestedFrom('?sandbox=1'), true);
  assert.equal(s.requestedFrom('?host=E2E001&sandbox'), true, 'bare flag');
  assert.equal(s.requestedFrom('?a=1&voice=1&sandbox=true'), true);
  assert.equal(s.requestedFrom('?sandbox=0'), false);
  assert.equal(s.requestedFrom('?sandbox=false'), false);
  assert.equal(s.requestedFrom('?host=E2E001'), false);
  assert.equal(s.requestedFrom(''), false);
});

test('the respawn scheduler fires once per schedule and replaces on re-schedule', () => {
  const s = attachSandbox(null);
  s.schedule('d1', 2);
  s.schedule('d2', 0.5);
  assert.deepEqual(s.tick(0.4), [], 'nothing due before its time');
  assert.deepEqual(s.tick(0.2), ['d2'], 'the short one fires');
  assert.deepEqual(s.tick(1.5), ['d1'], 'the long one fires after the rest');
  assert.equal(s.diag.respawns, 2);
  // a fired schedule never drips again
  assert.deepEqual(s.tick(10), []);

  s.schedule('x', 5);
  s.schedule('x', 0.1); // re-schedule wins — no double-fire from the original 5s
  assert.deepEqual(s.tick(0.2), ['x']);
  assert.equal(s.diag.respawns, 3);
});

test('bounded sets: overflow is dropped and counted, never grown', () => {
  const s = attachSandbox(null, { maxScheduled: 2 });
  assert.equal(s.schedule('a', 1), true);
  assert.equal(s.schedule('b', 1), true);
  assert.equal(s.schedule('c', 1), false, 'third schedule dropped');
  assert.equal(s.diag.dropped, 1);
  assert.equal(s.mark('m1'), true);
  assert.equal(s.mark('m2'), true);
  assert.equal(s.mark('m3'), false, 'dummy set capped too');
  s.tick(2); // frees the pending slots
  assert.equal(s.schedule('c', 1), true, 'capacity returns as countdowns fire');
});

test('junk ticks and exit/dispose leave clean diag', () => {
  const s = attachSandbox(null);
  s.enter();
  assert.equal(s.diag.active, true);
  s.schedule('d1', 1);
  assert.deepEqual(s.tick(NaN), [], 'non-finite dt fires nothing');
  assert.deepEqual(s.tick(-5), []);
  s.mark('m1');
  s.exit();
  assert.equal(s.diag.active, false);
  assert.equal(s.diag.scheduled, 0);
  assert.equal(s.diag.dummies, 0);
  assert.deepEqual(s.tick(10), [], 'exit cleared the queue');
  s.schedule('d9', 1);
  s.dispose();
  assert.equal(s.diag.scheduled, 0);
});