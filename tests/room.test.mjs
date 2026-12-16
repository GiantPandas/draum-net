// AuthorityRoom behaviour with fake PeerJS peers/connections: the abuse bounds and input
// freshness that protect a room from stalled or flooding clients (ported from friendslop).
import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthorityRoom } from '../packages/net/src/room.js';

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
  const room = new AuthorityRoom(peer, {
    onMessage: (id, msg) => seen.push({ id, msg }),
    onPeerJoin: () => {},
    onPeerLeave: () => {},
  });
  const connect = (peerId) => {
    const c = fakeConn(peerId);
    onConn(c);
    return c;
  };
  return { room, seen, connect };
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
  for (let i = 0; i < 200; i++) c.emit('data', wire({ t: 'ping' }));
  assert.equal(seen.length, 160); // MSG_RATE_CAP per window; the rest silently dropped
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