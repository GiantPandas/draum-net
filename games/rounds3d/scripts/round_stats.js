/**
 * round_stats.js — the between-rounds stat ledger + "interesting facts" selector (REQ-041).
 *
 * Author ask 2026-12-20: "Stats screen between rounds with interesting facts. Most jumps,
 * most headshot, highest damage dealt/taken ect."
 *
 * Pure lane: no three import, no DOM — the fact selector is unit-gated in
 * tests/round_stats.test.mjs. The AUTHORITY accumulates the ledger during the round
 * (invariant 1: clients never claim stats — authority is truth) and broadcasts the rows
 * on round end via the additive `round_stats` event (invariant 6: unknown kinds are
 * ignored by old peers, no version bump). Display-only: facts never feed back into the sim.
 */

/** Zeroed per-round ledger for one member. Reset at every round start. */
export function emptyRoundStats() {
  return { jumps: 0, shots: 0, hits: 0, heads: 0, dealt: 0, taken: 0, kills: 0, deaths: 0, parries: 0 };
}

/** Accuracy facts only count players who actually shot — 1/1 = 100% is noise, not aim. */
export const FACT_MIN_SHOTS = 5;

/**
 * Pick the interesting facts out of one round's stat rows: the top performer per category,
 * categories with no leader (everyone zero) omitted, ties joined. Fixed category order so
 * the panel reads the same way every round.
 *
 * @param {Array<{id:number, name:string, jumps:number, shots:number, hits:number, heads:number,
 *   dealt:number, taken:number, kills:number, deaths:number, parries:number}>} rows
 * @returns {Array<{icon:string, label:string, value:string|number, names:string[], ids:number[]}>}
 */
export function roundFacts(rows) {
  const facts = [];
  const leader = (label, icon, get, fmt) => {
    let best = null;
    for (const r of rows) {
      const v = get(r);
      if (!(v > 0)) continue; // no leader in this category — skip it entirely
      if (best === null || v > best.v) best = { v, rs: [r] };
      else if (v === best.v) best.rs.push(r);
    }
    if (!best) return;
    facts.push({
      icon, label,
      value: fmt ? fmt(best.v) : best.v,
      names: best.rs.map((r) => r.name),
      ids: best.rs.map((r) => r.id),
    });
  };
  leader('Most eliminations', '☠️', (r) => r.kills);
  leader('Most damage dealt', '💥', (r) => r.dealt, (v) => Math.round(v));
  leader('Most damage taken', '🛡️', (r) => r.taken, (v) => Math.round(v));
  leader('Most headshots', '🎯', (r) => r.heads);
  leader('Most jumps', '🦘', (r) => r.jumps);
  leader('Most parries', '🫧', (r) => r.parries);
  // Sharpest aim: hit RATE among players who shot enough for the rate to mean something.
  let bestAcc = null;
  for (const r of rows) {
    if (r.shots < FACT_MIN_SHOTS) continue;
    const acc = r.hits / r.shots;
    if (bestAcc === null || acc > bestAcc.acc) bestAcc = { acc, rs: [r] };
    else if (acc === bestAcc.acc) bestAcc.rs.push(r);
  }
  if (bestAcc) {
    facts.push({
      icon: '🔫', label: 'Sharpest aim',
      value: Math.round(bestAcc.acc * 100) + '%',
      names: bestAcc.rs.map((r) => r.name),
      ids: bestAcc.rs.map((r) => r.id),
    });
  }
  return facts;
}