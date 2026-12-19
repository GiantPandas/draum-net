import test from 'node:test';
import assert from 'node:assert/strict';
import { encode, decode, moveVector, roomCode, ticket, PROTO_VERSION } from '../packages/net/src/protocol.js';

test('encode stamps the protocol version and round-trips', () => {
  const msg = { t: 'snap', seq: 3, players: [{ id: 1, name: 'a', score: 0, x: 1.5, z: -2 }] };
  assert.deepEqual(decode(encode(msg)), { v: PROTO_VERSION, ...msg });
});

test('decode rejects junk and foreign versions', () => {
  assert.equal(decode(null), null);
  assert.equal(decode(123), null);
  assert.equal(decode('{not json'), null);
  assert.equal(decode(JSON.stringify({ t: 'x' })), null); // no version stamp
  assert.equal(decode(JSON.stringify({ v: PROTO_VERSION + 1, t: 'x' })), null); // wrong version
  assert.equal(decode(JSON.stringify({ v: PROTO_VERSION, n: 1 })), null); // no message type
});

test('moveVector clamps and sanitizes (invariant: clients send inputs, bounded)', () => {
  assert.deepEqual(moveVector([0.5, -2]), [0.5, -1]);
  assert.deepEqual(moveVector([NaN, 'x']), [0, 0]);
  assert.deepEqual(moveVector('nope'), [0, 0]);
  assert.deepEqual(moveVector([3]), [0, 0]);
  assert.deepEqual(moveVector([Infinity, 0]), [0, 0]);
});

test('room codes use the unambiguous alphabet', () => {
  for (let i = 0; i < 50; i++) {
    assert.match(roomCode(), /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
  }
});

test('room codes ignore a seeded Math.random (the engine overrides it in-browser)', () => {
  // Regression (the "always MMAGZQ" bug): roomCode() used to call Math.random(), but in the browser
  // the engine swaps Math.random for a seeded, deterministic generator (lockstep/replay) — so every
  // room was handed the SAME code. Pin Math.random to a fixed value (simulating the engine) and
  // roomCode must STILL vary: it has to draw from crypto.getRandomValues, not Math.random. With the
  // bug, every draw collapses to one code and this gate goes red.
  const real = Math.random;
  Math.random = () => 0.5;
  try {
    const codes = new Set();
    for (let i = 0; i < 12; i++) codes.add(roomCode());
    assert.ok(codes.size > 1, 'roomCode drew from Math.random (which the engine seeds) — room codes are reproducible');
  } finally {
    Math.random = real;
  }
});

test('tickets are 32 hex chars and not repeated', () => {
  const a = ticket();
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.notEqual(a, ticket());
});