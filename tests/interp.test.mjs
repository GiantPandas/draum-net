// Snapshot interpolation math, lifted from the rounds3d pattern that killed the "jittery player"
// bug class. Pure and clock-injected — every assertion is deterministic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { InterpBuffer, attachInterp, DEFAULT_DELAY } from '../packages/features/interp/index.js';

test('sample lerps between the bracketing entries', () => {
  const buf = new InterpBuffer({ delay: 0 });
  buf.feed(1, { x: 0, z: 0 });
  buf.feed(2, { x: 10, z: 4 });
  assert.deepEqual(buf.sample(1.5), { t: 1.5, x: 5, z: 2 }); // half-way: exact in binary
  assert.equal(buf.sample(2).x, 10); // exactly at the newest entry: the newest truth
});

test('the render delay holds the pose behind the newest pair', () => {
  const buf = new InterpBuffer({ delay: DEFAULT_DELAY });
  buf.feed(2.00, { x: 0 });
  buf.feed(2.05, { x: 10 });
  // render time = 2.05 - 0.08 = 1.97 → before the first entry → clamp to the oldest (hold)
  const pose = buf.sample(2.05);
  assert.equal(pose.x, 0);
  assert.ok(buf.holds >= 1, 'clamped samples are counted as holds');
});

test('a stalled stream holds the nearest end instead of extrapolating', () => {
  const buf = new InterpBuffer({ delay: 0 });
  buf.feed(5.0, { x: 3 });
  buf.feed(5.1, { x: 6 });
  assert.equal(buf.sample(9.9).x, 6, 'far ahead of the stream: hold the newest');
  assert.equal(buf.sample(1.0).x, 3, 'behind everything: hold the oldest');
});

test('the buffer is bounded and drops the oldest entry', () => {
  const buf = new InterpBuffer({ max: 3, delay: 0 });
  for (let i = 0; i < 6; i++) buf.feed(i * 0.05, { x: i });
  assert.equal(buf.size, 3);
  // oldest surviving entry is i=3; render inside the last pair only
  assert.deepEqual(buf.entries.map((e) => e.x), [3, 4, 5]);
});

test('yaw interpolates on the shortest arc', () => {
  const buf = new InterpBuffer({ delay: 0 });
  buf.feed(0, { yaw: 3.0 });  // just past +π
  buf.feed(1, { yaw: -3.0 }); // just past -π — the short way between them crosses ±π, not 0
  const mid = buf.sample(0.5);
  assert.ok(Math.abs(mid.yaw) > 3.0, `shortest arc stays near ±π (got ${mid.yaw.toFixed(3)})`);
});

test('clear kills every pair; sample returns null until refilled', () => {
  const buf = new InterpBuffer({ delay: 0 });
  buf.feed(0, { x: 1 });
  buf.feed(1, { x: 2 });
  assert.ok(buf.sample(0.5));
  buf.clear();
  assert.equal(buf.size, 0);
  assert.equal(buf.sample(0.5), null);
  buf.feed(0, { x: 7 }); // one entry is not enough to interpolate
  assert.equal(buf.sample(0), null);
  buf.feed(1, { x: 9 });
  assert.equal(buf.sample(0.5).x, 8);
});

test('junk feeds are ignored without poisoning the buffer', () => {
  const buf = new InterpBuffer({ delay: 0 });
  buf.feed(NaN, { x: 1 });
  buf.feed(1, null);
  buf.feed(2, { x: 'no' }); // non-numeric field is skipped at sample time, entry still lands
  assert.equal(buf.size, 1);
  const pose = new InterpBuffer({ delay: 0 });
  pose.feed(0, { x: 1, hp: NaN });
  pose.feed(1, { x: 3, hp: NaN });
  const s = pose.sample(0.5);
  assert.equal(s.x, 2);
  assert.ok(!('hp' in s), 'non-finite fields never interpolate');
});

test('attachInterp manages keyed buffers with plain diagnostics', () => {
  const interp = attachInterp(null, { delay: 0 });
  interp.feed(1, 0.0, { x: 0 });
  interp.feed(1, 0.5, { x: 10 });
  interp.feed(1, 1.0, { x: 20 }); // cap 3: all entries survive; pairs still valid
  assert.equal(interp.sample(1, 0.75).x, 15);
  interp.clear(1);
  assert.equal(interp.sample(1, 0.75), null);
  assert.ok(interp.diag.maxBuffer >= 2);
  interp.dispose();
  assert.equal(JSON.parse(JSON.stringify(interp.diag)).buffers, 1); // diag stays serializable
});