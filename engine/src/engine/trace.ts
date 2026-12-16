/** What happened in a run: prints, signals, sounds, scene changes, errors, sampled values and the cost per tick. */

export type EventKind = "print" | "signal" | "sound" | "scene" | "quit" | "warn" | "error";

export interface TraceEvent {
  tick: number;
  t: number;
  kind: EventKind;
  /** The node, by name (or path when named the same as others). */
  node?: string;
  name?: string;
  text?: string;
  /** A warning's rule id (load-404, async-hook…). */
  rule?: string;
  /** A warning's file:line in the game's files. */
  at?: string;
  /** A print the game made with console.log, info, debug or warn rather than print(). */
  fromConsole?: true;
}

export interface ErrorRecord {
  message: string;
  /** file:line in the game's files, when the stack says. */
  at?: string;
  node?: string;
  during?: string;
  /** The rule id of an engine-reported error (load-timeout). */
  rule?: string;
  count: number;
  tick: number;
  t: number;
}

export interface Sample {
  t: number;
  values: Record<string, unknown>;
}

export interface Perf {
  /** Ticks measured: every tick after the first, which warms up (compiles, allocates) and is kept apart. */
  ticks: number;
  firstTick: number;
  /** Totals in ms. */
  script: number;
  physics: number;
  total: number;
  maxTick: number;
  maxTickAt: number;
}

const EVENT_CAP = 20000;

/** Errors whose message starts with their own site, found by the engine: their stack gives no second one. */
const sited = new WeakSet<object>();

/** @internal marks an error whose message starts with its site (a reserved field's line) and returns it. */
export function sitedError(e: Error): Error {
  sited.add(e);
  return e;
}

/**
 * The file and line of an error, from its stack: the first frame in the game's own files. An error whose message
 * starts with its site has none apart.
 */
export function locate(e: unknown): { message: string; at?: string } {
  const err = e as Error;
  const message = err && typeof err === "object" && "message" in err ? `${err.name && err.name !== "Error" ? err.name + ": " : ""}${err.message}` : String(e);
  if (sited.has(err)) return { message };
  const stack = (err && typeof err === "object" && typeof err.stack === "string" ? err.stack : "") || "";
  const m = stack.match(/\/g\/\d+\/([^\s)]+?):(\d+):(\d+)/);
  return m ? { message, at: `${decodeURIComponent(m[1])}:${m[2]}:${m[3]}` } : { message };
}

export class Trace {
  readonly events: TraceEvent[] = [];
  dropped = 0;
  readonly errors = new Map<string, ErrorRecord>();
  readonly samples: Sample[] = [];
  readonly perf: Perf = { ticks: 0, firstTick: 0, script: 0, physics: 0, total: 0, maxTick: 0, maxTickAt: 0 };
  /** Signals by "node.signal": how many, first and last time. */
  readonly signalCounts = new Map<string, { count: number; first: number; last: number }>();
  /** Echo prints and errors to the console (live play). */
  echo = true;

  add(e: TraceEvent) {
    if (e.kind === "signal") {
      const key = `${e.node}.${e.name}`;
      const c = this.signalCounts.get(key);
      if (c) {
        c.count++;
        c.last = e.t;
      } else this.signalCounts.set(key, { count: 1, first: e.t, last: e.t });
    }
    if (this.events.length < EVENT_CAP) this.events.push(e);
    else this.dropped++;
  }

  /**
   * Adds a warning unless one with its rule and site is in (a rule warning with no site, or one with no rule: its text);
   * returns whether it was added. `about` is what a warning about names names (misspelt actions or a sound): such a
   * warning is kept once per rule, site and names, so each misspelt name asked for at one line gets its own.
   */
  warn(e: TraceEvent, about?: string): boolean {
    const key = e.rule && e.at ? `${e.rule}@${e.at}${about === undefined ? "" : `#${about}`}` : `${e.rule ?? ""}:${e.text}`;
    if (this.warned.has(key)) return false;
    this.warned.add(key);
    this.add(e);
    return true;
  }
  private warned = new Set<string>();

  error(e: unknown, tick: number, t: number, node?: string, during?: string, extra: { rule?: string; at?: string } = {}) {
    const found = locate(e);
    const message = found.message;
    const at = extra.at ?? found.at;
    const key = `${message}@${at ?? ""}`;
    const rec = this.errors.get(key);
    if (rec) rec.count++;
    else {
      this.errors.set(key, { message, at, node, during, rule: extra.rule, count: 1, tick, t });
      this.add({ tick, t, kind: "error", node, text: `${at ? at + ": " : ""}${message}` });
      if (this.echo) console.error(`${node ? node + ": " : ""}${during ? `in ${during}: ` : ""}${message}${at ? ` (${at})` : ""}`, e);
    }
  }

  /** After a tick: `tick` is the count of ticks done, so the first is 1. */
  tickDone(ms: number, scriptMs: number, physicsMs: number, tick: number) {
    const p = this.perf;
    if (tick === 1) {
      p.firstTick = ms;
      return;
    }
    p.ticks++;
    p.total += ms;
    p.script += scriptMs;
    p.physics += physicsMs;
    if (ms > p.maxTick) {
      p.maxTick = ms;
      p.maxTickAt = tick;
    }
  }
}
