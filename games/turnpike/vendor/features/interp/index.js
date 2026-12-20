// Interp plugin — render remote actors BETWEEN the last two received snapshots instead of chasing
// them. Lifted from RaverRounds3D's proven pattern ("P1 buttery, P2 jittery" was this bug): an
// exponential lerp toward 20 Hz arrivals pulses velocity on every packet; a bounded-delay buffer
// reads as constant motion and only ever draws states the authority already sent (invariant 2 —
// interpolation renders *received* truth, so a late snapshot corrects, never the other way).
//
// Pure math with an injected clock: no DOM, no draum import, fully unit-tested (tests/interp.test.mjs).
// The game feeds it at snapshot arrival and samples it every frame, mapping the pose onto whatever
// actor representation it has.
//
// Usage:
//   const buf = new InterpBuffer({ delay: 0.08 });      // ~1.6 snapshot intervals behind newest
//   buf.feed(performance.now() / 1000, { x, y, z, yaw });  // at each received snapshot (not each tick)
//   const pose = buf.sample(performance.now() / 1000);     // every frame; null until 2+ entries
//   buf.clear();                                              // teleport / first reveal: pairs are dead
// Or keyed multi-actor management via attachInterp(game, opts).

export const DEFAULT_DELAY = 0.08; // seconds behind the newest snapshot pair (20 Hz ≈ 1.6 intervals)
const MAX_ENTRIES = 3;             // bounded: a stalled stream must not grow memory

/** Shortest-arc interpolation for angle-like fields so facing never spins the long way. */
function lerpArc(a, b, k) {
  let d = b - a;
  d = (((d + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  return a + d * k;
}

export class InterpBuffer {
  constructor({ delay = DEFAULT_DELAY, max = MAX_ENTRIES, arcs = ['yaw'] } = {}) {
    this.delay = delay;
    this.max = max;
    this.arcs = new Set(arcs);
    this.entries = []; // [{ t, ...pose }] oldest first — feed order is arrival order
    this.holds = 0;    // samples clamped at a buffer end (stream stall signal for diag)
  }

  get size() {
    return this.entries.length;
  }

  /** Record one received snapshot. `nowSec` comes from the game's clock; poses are copied, not held. */
  feed(nowSec, pose) {
    if (!pose || typeof nowSec !== 'number' || !Number.isFinite(nowSec)) return;
    this.entries.push({ t: nowSec, ...pose });
    while (this.entries.length > this.max) this.entries.shift();
  }

  /** A teleport invalidates every interpolated pair — call on first reveal and any jump. */
  clear() {
    this.entries.length = 0;
  }

  /**
   * The pose to render `delay` seconds behind the newest entry: lerp between the two entries
   * bracketing that render time. Outside the buffer (stalled or ahead of stream) the nearest end is
   * held — never extrapolated. Returns null until there are at least two entries (the game keeps its
   * own fallback for warm-up). Arc-listed fields interpolate on the shortest arc.
   */
  sample(nowSec) {
    const n = this.entries.length;
    if (n < 2 || typeof nowSec !== 'number') return null;
    const t = nowSec - this.delay;
    let a = this.entries[0];
    let b = this.entries[n - 1];
    for (let i = 0; i < n - 1; i++) {
      if (t >= this.entries[i].t && t <= this.entries[i + 1].t) {
        a = this.entries[i];
        b = this.entries[i + 1];
        break;
      }
    }
    const span = b.t - a.t;
    const k = span > 0 ? Math.min(1, Math.max(0, (t - a.t) / span)) : 1;
    if (k === 0 || k === 1) this.holds += 1; // clamped at an end: the stream stalled or ran ahead
    const out = { t };
    for (const key of Object.keys(a)) {
      if (key === 't') continue;
      const av = a[key];
      const bv = b[key];
      if (typeof av !== 'number' || typeof bv !== 'number' || !Number.isFinite(av) || !Number.isFinite(bv)) continue;
      out[key] = this.arcs.has(key) ? lerpArc(av, bv, k) : av + (bv - av) * k;
    }
    return out;
  }
}

/**
 * Keyed manager for per-actor buffers — the attach-shaped entry point so games get contract-style
 * diagnostics for free. Keys are whatever identifies a remote actor (member ids).
 * opts: { delay, max, arcs } passed through to every buffer. diag is plain and serializable.
 */
export function attachInterp(game, opts = {}) {
  const buffers = new Map();
  const api = {
    diag: { buffers: 0, feeds: 0, samples: 0, holds: 0, maxBuffer: 0 },
    feed(key, nowSec, pose) {
      let buf = buffers.get(key);
      if (!buf) {
        buf = new InterpBuffer(opts);
        buffers.set(key, buf);
        this.diag.buffers += 1;
      }
      const before = buf.size;
      buf.feed(nowSec, pose);
      this.diag.feeds += 1;
      if (buf.size > this.diag.maxBuffer) this.diag.maxBuffer = buf.size;
      return buf.size - before >= 0; // feeds are best-effort; junk poses simply don't land
    },
    clear(key) {
      buffers.get(key)?.clear();
    },
    sample(key, nowSec) {
      const pose = buffers.get(key)?.sample(nowSec) ?? null;
      if (pose) this.diag.samples += 1;
      let holds = 0;
      for (const buf of buffers.values()) holds += buf.holds;
      this.diag.holds = holds;
      return pose;
    },
    forget(key) {
      buffers.delete(key);
    },
    dispose() {
      buffers.clear();
    },
  };
  return api;
}