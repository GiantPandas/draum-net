// AuthorityRoom + RoomSession behaviour with fake PeerJS peers/connections: the abuse bounds,
// input freshness, reconnect tokens and RTT telemetry that protect a room (ported from friendslop).
import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthorityRoom, RoomSession } from '../packages/net/src/room.js';

function fakeConn(peerId) {
  const handlers = {};
  return {
    peer: peerId,
    open: true,
    dataChannel: { bufferedAmount: 0 },
    sent: [],
    closed: false,
    on(ev, fn) { (handlers[ev] ??= []).push(fn); },
    emit(ev, arg) { for (const fn of handlers[ev] ?? []) fn(arg); },
    send(text) { this.sent.push(text); },
    close() { if (!this.closed) { this.closed = true; this.open = false; this.emit('close'); } },
  };
}

function makeRoom(opts = {}) {
  let onConn = null;
  const peer = { on(ev, fn) { if (ev === 'connection') onConn = fn; } };
  const seen = [];
  const joins = [];
  const leaves = [];
  const room = new AuthorityRoom(peer, {
    onMessage: (id, msg) => seen.push({ id, msg }),
    onPeerJoin: (member, info) => joins.push({ member, info }),
    onPeerLeave: (id) => leaves.push(id),
    ...opts,
  });
  const connect = (peerId) => {
    const c = fakeConn(peerId);
    onConn(c);
    return c;
  };
  return { room, seen, joins, leaves, connect };
}

const wire = (msg) => JSON.stringify({ v: 1, ...msg });

test('hello names the member and routes later messages to the game', () => {
  const { room, seen, connect } = makeRoom();
  const c = connect('p1');
  c.emit('data', wire({ t: 'hello', name: 'Bob' }));
  assert.equal([...room.members.values()][0].name, 'Bob');
  c.emit('data', wire({ t: 'action', kind: 'shoot' }));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].msg.kind, 'shoot');
});

test('inputs are deduped by seq with a bounded lookahead', () => {
  const { room, connect } = makeRoom();
  const c = connect('p1');
  const id = [...room.members.keys()][0];
  const entry = room.members.get(id);
  c.emit('data', wire({ t: 'input', seq: 5, move: [1, 0] }));
  assert.equal(entry.lastSeq, 5);
  c.emit('data', wire({ t: 'input', seq: 3, move: [0, 1] })); // stale
  assert.equal(entry.lastSeq, 5);
  assert.deepEqual(entry.lastInput.move, [1, 0]);
  c.emit('data', wire({ t: 'input', seq: 5 + 241, move: [0, 0] })); // beyond lookahead: rejected
  assert.equal(entry.lastSeq, 5);
  c.emit('data', wire({ t: 'input', seq: 5 + 240, move: [0, 0] })); // edge of lookahead: accepted
  assert.equal(entry.lastSeq, 5 + 240);
});

test('message rate is capped per connection (excess dropped, session lives)', () => {
  const { seen, connect } = makeRoom();
  const c = connect('p1');
  // pings are consumed by the bridge now — the cap must be proven on game-routed messages
  for (let i = 0; i < 200; i++) c.emit('data', wire({ t: 'chat', text: `m${i}` }));
  assert.equal(seen.length, 160); // MSG_RATE_CAP per window; the rest silently dropped
});

test('ping is answered with a pong echo and never reaches the game', () => {
  const { seen, connect } = makeRoom();
  const c = connect('p1');
  c.emit('data', wire({ t: 'ping', time: 12345 }));
  assert.equal(seen.length, 0); // telemetry stays in the bridge
  const pong = JSON.parse(c.sent.at(-1));
  assert.equal(pong.t, 'pong');
  assert.equal(pong.time, 12345);
});

test('a reconnect token reclaims the reserved seat with its old member id', () => {
  const { room, joins, connect } = makeRoom();
  const c1 = connect('p1');
  c1.emit('data', wire({ t: 'hello', name: 'Bob' }));
  const id = [...room.members.keys()][0];
  const token = room.members.get(id).token;
  assert.ok(typeof token === 'string' && token.length > 0, 'members carry a seat token');
  c1.emit('close');
  assert.equal(room.members.size, 0);

  const c2 = connect('p2');
  c2.emit('data', wire({ t: 'hello', name: 'Bob', token }));
  assert.equal(joins.at(-1).info.resumed, true);
  assert.deepEqual([...room.members.keys()], [id], 'the seat came back under the same id');
  assert.notEqual(room.members.get(id).token, token, 'a fresh secret guards the reclaimed seat');
});

test('a wrong or missing token joins fresh instead of hijacking a seat', () => {
  const { room, joins, connect } = makeRoom();
  const c1 = connect('p1');
  c1.emit('data', wire({ t: 'hello', name: 'Bob' }));
  const id = [...room.members.keys()][0];
  c1.emit('close');

  const c2 = connect('p2');
  c2.emit('data', wire({ t: 'hello', name: 'Mallory', token: 'not-the-token' }));
  assert.equal(joins.at(-1).info.resumed, false);
  assert.notEqual([...room.members.keys()][0], id, 'no seat was reclaimed');
});

test('session measures RTT from pong echoes and hides telemetry from the game', () => {
  const conn = fakeConn('p1');
  const seen = [];
  const session = new RoomSession(conn, { onMessage: (msg) => seen.push(msg) });
  assert.equal(session.rtt, null);
  conn.emit('data', wire({ t: 'welcome', youId: 7 }));
  assert.equal(session.youId, 7);
  conn.emit('data', wire({ t: 'pong', time: Date.now() - 80 }));
  assert.ok(session.rtt >= 70 && session.rtt < 5000, `rtt measured (${session.rtt})`);
  assert.equal(seen.length, 0); // pongs never surface as game messages
});

test('sends are skipped for channels falling behind (backpressure gate)', () => {
  const { room, connect } = makeRoom();
  const c = connect('p1');
  c.dataChannel.bufferedAmount = 200 * 1024; // above the 128 KB gate
  room.broadcast({ t: 'snap' });
  assert.equal(c.sent.length, 0);
  c.dataChannel.bufferedAmount = 0;
  room.broadcast({ t: 'snap' });
  assert.equal(c.sent.length, 1);
});

test('freshInput expires a stalled tab but keeps a live one', () => {
  const { room, connect } = makeRoom();
  const c = connect('p1');
  const id = [...room.members.keys()][0];
  c.emit('data', wire({ t: 'input', seq: 1, move: [1, 0] }));
  assert.ok(room.freshInput(id), 'just-arrived input must be fresh');
  room.members.get(id).lastInputAt -= 300; // simulate a tab that stopped sending
  assert.equal(room.freshInput(id), null);
  assert.ok(room.freshInput(id, 500), 'a generous window still reads it as fresh');
});

// --- BUG-010: the liveness gap — a closed/slept/crashed tab never fires conn `close`,
// so the authority's only removal path lags forever and the player lingers in the roster.

test('BUG-010 repro: a member gone silent is reaped by the liveness timeout (leave fires, seat reserved)', async () => {
  const { room, leaves, connect } = makeRoom({ livenessTimeoutMs: 60, livenessSweepMs: 15 });
  const c = connect('p1');
  c.emit('data', wire({ t: 'hello', name: 'Bob' }));
  const id = [...room.members.keys()][0];
  const token = room.members.get(id).token;

  // the tab dies without a clean goodbye: no close event, nothing more heard from Bob
  await new Promise((r) => setTimeout(r, 300));

  assert.equal(room.members.size, 0, 'the silent member left the roster');
  assert.deepEqual(leaves, [id], 'onPeerLeave fired through the same path conn-close uses');
  assert.ok(room.reserved.has(id), 'the seat stays reclaimable like any departure');

  // a same-tab rejoin reclaims the seat with its token, exactly like a conn-close departure
  const c2 = connect('p2');
  c2.emit('data', wire({ t: 'hello', name: 'Bob', token }));
  assert.equal(room.members.get(id)?.name, 'Bob', 'the reclaimed seat came back under the same id');
});

test('BUG-010 guard: a member still heard from is never reaped — pings AND inputs count (no false kicks)', async () => {
  const { room, leaves, connect } = makeRoom({ livenessTimeoutMs: 80, livenessSweepMs: 15 });
  const c = connect('p1');
  c.emit('data', wire({ t: 'hello', name: 'Bob' }));
  const id = [...room.members.keys()][0];

  // stay heard-from for ~300 ms (several sweep cycles) on pings alone, then switch to inputs alone
  const pingUntil = Date.now() + 150;
  while (Date.now() < pingUntil) {
    c.emit('data', wire({ t: 'ping', time: Date.now() }));
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(room.members.has(id), 'a pinging member survives');
  assert.deepEqual(leaves, []);

  let seq = 10;
  const inputUntil = Date.now() + 150;
  while (Date.now() < inputUntil) {
    c.emit('data', wire({ t: 'input', seq: seq++, move: [1, 0] }));
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(room.members.has(id), 'an input-only member (no pings) survives too');
  assert.deepEqual(leaves, [], 'no false kick on a live member');

  // and the moment the inputs stop, the same window reaps it — the guard costs nothing
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(room.members.size, 0, 'silence after liveness still reaps');
  assert.deepEqual(leaves, [id]);
});

test('BUG-010: a reaped member\'s half-open channel is closed, and a late goodbye cannot double-leave', async () => {
  const { room, leaves, connect } = makeRoom({ livenessTimeoutMs: 60, livenessSweepMs: 15 });
  const c = connect('p1');
  c.emit('data', wire({ t: 'hello', name: 'Bob' }));
  const id = [...room.members.keys()][0];

  await new Promise((r) => setTimeout(r, 300)); // reaped by the sweep, no goodbye ever sent

  assert.ok(c.closed, 'the half-open channel is closed so the zombie cannot keep routing');
  // a late/queued goodbye landing after the reap must be a no-op — one leave, not two
  c.emit('close');
  assert.deepEqual(leaves, [id], 'exactly one leave for one departure');
});