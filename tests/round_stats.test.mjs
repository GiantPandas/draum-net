import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyRoundStats, roundFacts, FACT_MIN_SHOTS } from '../games/rounds3d/scripts/round_stats.js';

// REQ-041: the between-round facts selector is pure lane logic — it decides WHAT the stats
// panel shows, so it is unit-gated here instead of waiting on a live match.

const row = (over) => ({ id: 0, name: 'A', jumps: 0, shots: 0, hits: 0, heads: 0, dealt: 0, taken: 0, kills: 0, deaths: 0, parries: 0, ...over });

test('emptyRoundStats is a zeroed ledger with every tracked field', () => {
  const rs = emptyRoundStats();
  for (const k of ['jumps', 'shots', 'hits', 'heads', 'dealt', 'taken', 'kills', 'deaths', 'parries']) {
    assert.equal(rs[k], 0, `${k} should start at zero`);
  }
});

test('roundFacts: no rows and all-zero rows produce no facts', () => {
  assert.deepEqual(roundFacts([]), []);
  assert.deepEqual(roundFacts([row({}), row({ id: 1, name: 'B' })]), [],
    'a round where nothing happened has no standout stats — the panel says so, not a wall of zeros');
});

test('roundFacts: one leader per category, fixed order, zero categories omitted', () => {
  const rows = [
    row({ id: 0, name: 'Ada', kills: 2, dealt: 150, taken: 80, heads: 1, jumps: 4, parries: 1, shots: 10, hits: 6 }),
    row({ id: 1, name: 'Bob', kills: 1, dealt: 90, taken: 120, heads: 0, jumps: 9, parries: 0, shots: 12, hits: 3 }),
  ];
  const facts = roundFacts(rows);
  const labels = facts.map((f) => f.label);
  // order pinned: eliminations → dealt → taken → heads → jumps → parries → aim
  assert.deepEqual(labels, ['Most eliminations', 'Most damage dealt', 'Most damage taken', 'Most headshots', 'Most jumps', 'Most parries', 'Sharpest aim']);
  assert.deepEqual(facts.map((f) => f.names), [['Ada'], ['Ada'], ['Bob'], ['Ada'], ['Bob'], ['Ada'], ['Ada']]);
  assert.equal(facts[0].value, 2);
  assert.equal(facts[1].value, 150);
  assert.equal(facts[6].value, '60%', 'accuracy formats as a rounded percentage');
});

test('roundFacts: categories with no leader are omitted entirely', () => {
  const rows = [row({ id: 0, name: 'Ada', kills: 1, dealt: 50, shots: 8, hits: 4 })];
  const labels = roundFacts(rows).map((f) => f.label);
  assert.ok(!labels.includes('Most headshots'), 'nobody headshot anyone — no headshot line');
  assert.ok(!labels.includes('Most parries'), 'nobody parried — no parry line');
  assert.ok(!labels.includes('Most jumps'), 'nobody jumped — no jump line');
  assert.ok(labels.includes('Most eliminations'));
});

test('roundFacts: ties join every tied player on one line', () => {
  const rows = [
    row({ id: 0, name: 'Ada', kills: 2 }),
    row({ id: 1, name: 'Bob', kills: 2 }),
    row({ id: 2, name: 'Cleo', kills: 1 }),
  ];
  const kills = roundFacts(rows).find((f) => f.label === 'Most eliminations');
  assert.deepEqual(kills.names, ['Ada', 'Bob'], 'tied leaders share the line');
  assert.deepEqual(kills.ids, [0, 1], 'ids ride along for the you-highlight');
});

test('roundFacts: accuracy needs a real sample — 1/1 is noise, not aim', () => {
  const rows = [row({ id: 0, name: 'Ada', shots: 1, hits: 1 })]; // perfect but meaningless
  assert.ok(!roundFacts(rows).some((f) => f.label === 'Sharpest aim'),
    `a single shot must not earn the aim line (min ${FACT_MIN_SHOTS})`);
  const rows2 = [
    row({ id: 0, name: 'Ada', shots: FACT_MIN_SHOTS, hits: FACT_MIN_SHOTS }), // 100% on the minimum sample
    row({ id: 1, name: 'Bob', shots: 40, hits: 20 }), // 50% on a big sample
  ];
  const aim = roundFacts(rows2).find((f) => f.label === 'Sharpest aim');
  assert.equal(aim.value, '100%', 'the minimum-sample perfect shooter wins the rate');
  assert.deepEqual(aim.names, ['Ada']);
});

test('roundFacts: damage values round for display (poison drip + sudden-death chip are fractional)', () => {
  const rows = [row({ id: 0, name: 'Ada', dealt: 12.3456, taken: 7.891 })];
  const facts = roundFacts(rows);
  assert.equal(facts.find((f) => f.label === 'Most damage dealt').value, 12);
  assert.equal(facts.find((f) => f.label === 'Most damage taken').value, 8);
});