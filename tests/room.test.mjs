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
    on(ev, fn) { (handlers[ev] ??= []).push(fn); },
    emit(ev, arg) { for (const fn of handlers[ev] ?? []) fn(arg); },
    send(text) { this.sent.push(text); },
  };
}

function makeRoom() {
  let onConn = null;
  const peer = { on(ev, fn) { if (ev === 'connection') onConn = fn; } };
  const seen = [];
  const joins = [];
  const room = new AuthorityRoom(peer, {
    onMessage: (id, msg) => seen.push({ id, msg }),
    onPeerJoin: (member, info) => joins.push({ member, info }),
    onPeerLeave: () => {},
  });
  const connect = (peerId) => {
    const c = fakeConn(peerId);
    onConn(c);
    return c;
  };
  return { room, seen, joins, connect };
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