// BUG-012: the rotation check reads the arena per round from the page-side watcher's transition
// log instead of harness-side probes that drift into the same round window under load. These are
// the reduction rules over that log — pure, unit-gated, consumed by scripts/e2e-rounds.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rotLvAt, rotSeq } from '../scripts/rot-probe.mjs';

// A realistic log: round 1 live, its draft, the round-2 intro (rotation atomic with roundN += 1),
// round 2 live, its draft, the round-3 intro. Plus the tick-order artifact: diag.lv is stamped
// synchronously inside _applyArena while diag.roundN follows on the next tick, so an entry can
// carry the NEW arena under the OLD roundN ({intro, 1, crossfire} below) — reductions must be
// first-wins / dedupe so that artifact can never misattribute.
const LOG = [
  { phase: 'round', roundN: 1, lv: 'ring' },
  { phase: 'round', roundN: 1, lv: 'ring' },
  { phase: 'draft', roundN: 1, lv: 'ring' },
  { phase: 'intro', roundN: 1, lv: 'crossfire' }, // artifact: lv led, roundN not yet ticked
  { phase: 'intro', roundN: 2, lv: 'crossfire' },
  { phase: 'round', roundN: 2, lv: 'crossfire' },
  { phase: 'draft', roundN: 2, lv: 'crossfire' },
  { phase: 'intro', roundN: 3, lv: 'maze' },
];

test('rotLvAt: the arena of a round is its first intro/round entry — drafts and artifacts excluded', () => {
  assert.equal(rotLvAt(LOG, 1), 'ring', 'first roundN=1 entry wins; the lv-led artifact cannot steal it');
  assert.equal(rotLvAt(LOG, 2), 'crossfire');
  assert.equal(rotLvAt(LOG, 3), 'maze');
  assert.equal(rotLvAt(LOG, 4), null, 'a round never observed reads null — the check fails loudly, never vacuously');
  assert.equal(rotLvAt([], 1), null);
});

test('rotLvAt: menu-phase and pre-match entries are ignored (no lv, roundN 0)', () => {
  const log = [{ phase: 'menu', roundN: 0, lv: null }, ...LOG];
  assert.equal(rotLvAt(log, 1), 'ring');
});

test('rotSeq: the observed arena sequence, deduped per round, chronological', () => {
  assert.deepEqual(rotSeq(LOG), [
    { n: 1, lv: 'ring' },
    { n: 2, lv: 'crossfire' },
    { n: 3, lv: 'maze' },
  ]);
  assert.deepEqual(rotSeq([]), []);
});
