// BUG-012: rotation-probe reduction (pure — the harness's unit lane). The e2e:rounds arena-rotation
// check used to compare two harness-side reads (round 1's arena at the first draft poll, "closed"
// at the first roundN>=2 poll); under fast rounds + authority load both reads drifted into the SAME
// round window and the pair-inequality reddened while the game's rotation demonstrably progressed.
// The fix captures the arena PER ROUND page-side (a 10 Hz watcher records (phase, roundN, lv)
// transitions into window.__rotLog) and reduces that log here — deterministic roundN transitions,
// no probe timing.
//
// Log entries are chronological. Two artifacts the reductions absorb by design:
//   - tick order: `diag.lv` is stamped synchronously inside _applyArena while `diag.roundN`
//     follows on the next tick, so an entry can carry the NEW arena under the OLD roundN.
//     rotLvAt is first-wins per round; rotSeq dedupes consecutive same-round entries — the
//     artifact can never misattribute a round's arena in either direction.
//   - draft/menu phases carry the previous round's values or none; only intro/round entries
//     define a round's live arena.

/** The arena of round `n`: the lv of its FIRST intro/round entry, null when never observed.
 *  Null is the loud failure the check wants — never a vacuous pass. */
export function rotLvAt(entries, n) {
  for (const e of entries ?? []) {
    if (e.roundN === n && (e.phase === 'intro' || e.phase === 'round') && e.lv) return e.lv;
  }
  return null;
}

/** The observed arena sequence [{ n, lv }] — chronological, one entry per round number, for the
 *  check's forensic label (the whole progression reads at a glance when a run misbehaves). */
export function rotSeq(entries) {
  const seq = [];
  for (const e of entries ?? []) {
    if ((e.phase === 'intro' || e.phase === 'round') && e.lv && seq.at(-1)?.n !== e.roundN) {
      seq.push({ n: e.roundN, lv: e.lv });
    }
  }
  return seq;
}

/** The page-side watcher source (BUG-012): records (phase, roundN, lv) transitions at 10 Hz from
 *  boot, so the log holds every round's arena regardless of harness-side busyness. Injected via
 *  addInitScript on the AUTHORITY tab — rotation is authority truth; client mirroring has its own
 *  check. Kept here (next to its reduction) so the capture and the rules stay in one diff. */
export const ROT_WATCHER = () => {
  window.__rotLog = [];
  let last = '';
  setInterval(() => {
    const d = window.__rounds3d;
    if (!d || !d.lv) return; // silent until the match stamps an arena
    const key = `${d.phase}|${d.roundN}|${d.lv}`;
    if (key !== last) {
      last = key;
      window.__rotLog.push({ phase: d.phase, roundN: d.roundN, lv: d.lv, t: Date.now() });
    }
  }, 100);
};
