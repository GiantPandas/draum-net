// Pure game rules — no engine, no DOM, no network. Everything here is deterministic and unit-tested
// (tests/rules.test.mjs): the authority's pickup scan and its respawn-spot choice. Keeping rules
// out of the Node3D glue means they run in plain node, so game-logic regressions surface without a
// browser. Networked games must keep this split: the wire only carries what the authority decided.
import { FIELD } from './level.js';

const RESPAWN_MARGIN = 2;       // keep chosen spots off the field edge (clamp-friendly)
const RESPAWN_MIN_SPACING = 2.5; // a respawn may not land on top of another coin or a player
const RESPAWN_TRIES = 12;

/**
 * The authority's pickup scan: every active coin with a player inside the radius.
 * playerPositions: iterable of [id, [x, z]]; coins: iterable of { id, x, z, active }.
 * Returns [{ playerId, coinId }] — possibly empty. Clients never run this; it is truth-decision code.
 */
export function scanPickup(playerPositions, coins, radius) {
  const hits = [];
  for (const coin of coins) {
    if (!coin.active) continue;
    for (const [playerId, pos] of playerPositions) {
      const d = Math.hypot(pos[0] - coin.x, pos[1] - coin.z);
      if (d < radius) {
        hits.push({ playerId, coinId: coin.id });
        break; // one coin, one collector — the first member in proximity takes it
      }
    }
  }
  return hits;
}

/**
 * Choose a respawn spot for a freshly collected coin: uniform over the field (with margin), at
 * least RESPAWN_MIN_SPACING from every taken spot. `taken` is an iterable of [x, z] — other active
 * coins plus live player positions, so respawns never bury a coin under someone. `rng` is injectable
 * for tests; production passes Math.random. Falls back to the field centre when crowded.
 */
export function pickRespawnSpot(taken = [], rng = Math.random) {
  const span = FIELD - RESPAWN_MARGIN;
  for (let i = 0; i < RESPAWN_TRIES; i++) {
    const x = (rng() * 2 - 1) * span;
    const z = (rng() * 2 - 1) * span;
    let clear = true;
    for (const [tx, tz] of taken) {
      if (Math.hypot(x - tx, z - tz) < RESPAWN_MIN_SPACING) { clear = false; break; }
    }
    if (clear) return [x, z];
  }
  return [0, 0]; // every candidate blocked: the centre is the safest remaining spot
}