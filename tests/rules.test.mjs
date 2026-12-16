// Pure game rules, no browser: the authority's pickup scan and its respawn-spot choice. This is
// the game-rules playtest lane — regressions in decision code surface here before any tab boots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scanPickup, pickRespawnSpot } from '../games/coin-rally/scripts/rules.js';
import { FIELD } from '../games/coin-rally/scripts/level.js';

// deterministic rng for the spawn choice (LCG — same seed always walks the same path)
function lcg(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

test('scanPickup finds the collector standing on an active coin', () => {
  const players = new Map([[1, [3, 0]], [2, [-9, 9]]]);
  const coins = [
    { id: 'a', x: 3.5, z: 0, active: true },  // 0.5u from player 1 → inside
    { id: 'b', x: 0, z: 0, active: true },     // far from everyone
    { id: 'c', x: 3.2, z: 0, active: false },  // taken already — never a hit
  ];
  const hits = scanPickup(players, coins, 1.2);
  assert.deepEqual(hits, [{ playerId: 1, coinId: 'a' }]);
});

test('scanPickup returns nothing when no coin is in reach', () => {
  const players = new Map([[1, [0, 0]]]);
  const coins = [{ id: 'a', x: 10, z: 10, active: true }];
  assert.deepEqual(scanPickup(players, coins, 1.2), []);
});

test('scanPickup can hit several coins in one tick, one collector per coin', () => {
  const players = new Map([[1, [0, 0]], [2, [1, 0]]]);
  const coins = [
    { id: 'a', x: 0.5, z: 0, active: true }, // player 1 (first in the map) takes it
    { id: 'b', x: 1.4, z: 0, active: true }, // player 2's reach
  ];
  assert.deepEqual(scanPickup(players, coins, 1.2), [
    { playerId: 1, coinId: 'a' },
    { playerId: 2, coinId: 'b' },
  ]);
});

test('pickRespawnSpot stays in the field and keeps its spacing', () => {
  const rng = lcg(42);
  for (let i = 0; i < 200; i++) {
    const [x, z] = pickRespawnSpot([[0, 0], [5, 5]], rng);
    assert.ok(Math.abs(x) <= FIELD && Math.abs(z) <= FIELD, `inside the field (${x}, ${z})`);
    for (const [tx, tz] of [[0, 0], [5, 5]]) {
      assert.ok(Math.hypot(x - tx, z - tz) >= 2.49, 'clear of every taken spot');
    }
  }
});

test('pickRespawnSpot is deterministic for a given seed', () => {
  const taken = [[0, 0], [-8, 8]];
  assert.deepEqual(pickRespawnSpot(taken, lcg(7)), pickRespawnSpot(taken, lcg(7)));
});

test('pickRespawnSpot falls back to the centre when every candidate is blocked', () => {
  // rng pinned to one corner: all twelve candidates collide with the taken spot there
  const pinned = () => 0;
  assert.deepEqual(pickRespawnSpot([[-(FIELD - 2), -(FIELD - 2)]], pinned), [0, 0]);
});