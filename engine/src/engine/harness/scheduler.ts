import type * as THREE from "three";
import type { Node3D } from "../node.js";
import type { SceneTree } from "../tree.js";
import { asGame, callSite, currentOwner, setBaseOwner, stackHere } from "./context.js";

/**
 * A tree's timers and animation frames on game time: setTimeout, setInterval, requestAnimationFrame and
 * requestIdleCallback from game code, tree.after and Node3D.after. A delay becomes a number of ticks
 * (`due = now + max(1, round(seconds / dt))`), so callbacks fire on the same tick in every run and every mode.
 *
 * Pause: a timer counts down only while its node would process. Those of nodes with processMode 'always' count every
 * tick (clock "all"); the others count unpaused ticks only (clock "active").
 *
 * Lifetimes: intervals, frames and this.after belong to their node and stop when it leaves the tree (one whose node is
 * out of the tree when it is due does not run); one-shots (setTimeout, tree.after) belong to the scene and a scene
 * change cancels them. Under an autoload everything lasts as long as the tree.
 *
 * The code after an `await` in a callback (`await new Promise((r) => setTimeout(r, 250))`, then the next timer) keeps
 * the callback's owner, for AWAITS more awaits: see `chain`.
 */

export type Kind = "timeout" | "interval" | "raf" | "after" | "nodeAfter" | "idle";
export type Scope = "node" | "scene" | "tree";

export interface Entry {
  id: number;
  kind: Kind;
  due: number;
  clock: "all" | "active";
  seq: number;
  /** Ticks between an interval's fires. */
  period: number;
  fn: Function;
  args: unknown[];
  owner: Node3D | null;
  scope: Scope;
  /** Where its function was first set (the stack is read only when a callback throws). */
  at: Error;
}

/** Ids start here, from one counter per page: a clear with an id of a disposed tree finds nothing, and smaller ids are the browser's. */
export const FIRST_ID = 1e9;
let nextId = FIRST_ID;

/**
 * How many more awaits the code after a callback's await keeps the callback's owner through. Each await of a promise
 * that settles in the same tick counts, and so does each return from an async function the code awaits.
 */
export const AWAITS = 8;

/**
 * Where a function was first set: a loop that sets the same function again (a requestAnimationFrame loop) reuses the
 * stack, which costs microseconds to take.
 */
const sites = new WeakMap<Function, Error>();

function siteOf(fn: Function): Error {
  let at = sites.get(fn);
  if (!at) sites.set(fn, (at = stackHere()));
  return at;
}

/**
 * The code after an `await` in a callback runs after the callback returns, as microtasks with no scope on the stack,
 * where currentOwner() is the base owner (ctx.owner). A chain is a microtask queued just before the callback runs. It
 * sets the base owner, so the microtasks the callback queued, which come right after it, see that owner. It also queues
 * itself again before they run, so it is in front of the microtasks they queue in turn: the code after the next await
 * keeps the owner too. After AWAITS rounds it stops. `done` marks a tick's last chain: it sets the base owner back to
 * null in every round, and resolves after its last one.
 */
function chain(owner: Node3D | null, done?: () => void) {
  let round = 0;
  const run = () => {
    setBaseOwner(owner);
    if (round++ < AWAITS) resolved.then(run);
    else done?.();
  };
  resolved.then(run);
}

/** Queues microtasks: a then on a settled promise costs a tenth of queueMicrotask. */
const resolved = Promise.resolve();

/** While the tree is paused, a node processes when it, or the nearest ancestor that says, has processMode 'always'. */
export function runsWhilePaused(n: Node3D): boolean {
  for (let o: THREE.Object3D | null = n; o; o = o.parent) {
    const mode = (o as Node3D).processMode;
    if (mode === "always") return true;
    if (mode === "pausable") return false;
  }
  return false;
}

const WHAT: Record<Kind, string> = {
  timeout: "a setTimeout",
  interval: "a setInterval",
  raf: "a requestAnimationFrame callback",
  after: "a tree.after callback",
  nodeAfter: "this.after",
  idle: "a requestIdleCallback callback",
};

export class Scheduler {
  private entries = new Map<number, Entry>();
  /** Animation frames in the order they were asked for. */
  private rafs: Entry[] = [];
  private seq = 0;
  /** The owner of the last chain queued in this tick's timer and frame phases (undefined: none yet). */
  private chained: Node3D | null | undefined = undefined;

  constructor(private tree: SceneTree) {}

  add(kind: Kind, fn: Function, delaySeconds: number, args: unknown[] = [], opts: { owner?: Node3D | null; scope?: Scope } = {}): number {
    const t = this.tree;
    const owner = opts.owner !== undefined ? opts.owner : currentOwner();
    let scope: Scope = opts.scope ?? (kind === "timeout" || kind === "after" || kind === "idle" || !owner ? "scene" : "node");
    if (owner?._autoload) scope = "tree";
    const clock = owner && runsWhilePaused(owner) ? "all" : "active";
    const steps = Math.max(1, Math.round(delaySeconds / t.dt));
    const e: Entry = {
      id: nextId++,
      kind,
      due: (clock === "all" ? t.tick : t.activeTick) + steps,
      clock,
      seq: this.seq++,
      period: kind === "interval" ? steps : 0,
      fn,
      args,
      owner,
      scope,
      at: siteOf(fn),
    };
    this.entries.set(e.id, e);
    if (kind === "raf") this.rafs.push(e);
    return e.id;
  }

  cancel(id: number): boolean {
    const e = this.entries.get(id);
    if (!e) return false;
    this.remove(e);
    return true;
  }

  private remove(e: Entry) {
    this.entries.delete(e.id);
    if (e.kind === "raf") {
      const i = this.rafs.indexOf(e);
      if (i >= 0) this.rafs.splice(i, 1);
    }
  }

  /**
   * The timer phase of a tick: every timer due on its own clock, in the order they were set. Pausable timers wait while
   * the tick is paused (tree._tickPaused: the pause state the tick began with, as the nodes saw it).
   */
  fire(tree: SceneTree): void {
    const paused = tree._tickPaused;
    const due: Entry[] = [];
    for (const e of this.entries.values()) {
      if (e.kind === "raf") continue;
      if (e.clock === "all" ? e.due <= tree.tick : !paused && e.due <= tree.activeTick) due.push(e);
    }
    if (!due.length) return;
    due.sort((a, b) => a.seq - b.seq);
    for (const e of due) {
      // an earlier callback cleared it
      if (!this.entries.has(e.id)) continue;
      if (orphan(tree, e)) {
        this.remove(e);
        continue;
      }
      if (e.kind === "interval") {
        e.due += e.period;
        e.seq = this.seq++;
      } else this.entries.delete(e.id);
      this.call(tree, e, e.args);
    }
  }

  /** The animation-frame phase, right after the timers: the frames asked for before it began, cb(game ms). */
  frame(tree: SceneTree): void {
    if (!this.rafs.length) return;
    const paused = tree._tickPaused;
    const list = this.rafs;
    this.rafs = [];
    const kept: Entry[] = [];
    for (const e of list) {
      // an earlier frame of this phase cancelled it
      if (!this.entries.has(e.id)) continue;
      if (paused && e.clock !== "all") {
        kept.push(e);
        continue;
      }
      this.entries.delete(e.id);
      if (!orphan(tree, e)) this.call(tree, e, [tree.time * 1000]);
    }
    // frames asked for during the phase run on the next tick, after the ones that waited
    this.rafs = kept.concat(this.rafs);
  }

  /**
   * After the frame phase: the base owner goes back to null behind the code after the awaits of this tick's callbacks.
   * The promise resolves once the chains have run (Engine.tick waits for it); null when no callback had an owner.
   */
  endChains(): Promise<void> | null {
    if (this.chained === undefined) return null;
    this.chained = undefined;
    return new Promise((resolve) => chain(null, resolve));
  }

  private call(tree: SceneTree, e: Entry, args: unknown[]) {
    // the microtasks the callback queues (the code after the game's await) belong to its owner
    if (e.owner !== (this.chained ?? null)) chain((this.chained = e.owner));
    try {
      tree._settle(asGame(e.owner, () => e.fn(...args)), e.owner, this.context(e));
    } catch (err) {
      tree._error(err, e.owner, this.context(e));
    }
  }

  /** "a setTimeout set at scripts/x.js:12:5 by Probe, which left the tree at 3.250 s": the `during` of its errors. */
  private context(e: Entry): string {
    const site = callSite(e.at);
    let s = WHAT[e.kind] + (site ? ` set at ${site}` : "");
    const o = e.owner;
    if (o) {
      s += ` by ${o.name || o.constructor.name}`;
      if (o.tree !== this.tree && o._leftAt !== null) {
        s += `, which left the tree at ${o._leftAt.toFixed(3)} s`;
        if (e.scope === "scene") s += "; this.after(seconds, fn) is cancelled when its node leaves";
      }
    }
    return s;
  }

  /** Cancels the node-scoped entries of a node that left the tree; returns how many. */
  cancelOwner(node: Node3D): number {
    let n = 0;
    for (const e of [...this.entries.values()]) {
      if (e.owner === node && e.scope === "node") {
        this.remove(e);
        n++;
      }
    }
    return n;
  }

  /** A mark: timers set from now on have this id or a larger one. */
  mark(): number {
    return nextId;
  }

  /**
   * Cancels the scene-scoped entries (a scene change), except those set from mark `from` up to mark `to` (the next
   * scene's constructors set them); returns how many.
   */
  cancelScene(from = Infinity, to = Infinity): number {
    let n = 0;
    for (const e of [...this.entries.values()]) {
      if (e.scope === "scene" && (e.id < from || e.id >= to)) {
        this.remove(e);
        n++;
      }
    }
    return n;
  }

  /**
   * Gives the ownerless entries set since `since` (a mark) to an autoload: its constructor set them. They count on its
   * clock from now on.
   */
  adopt(since: number, owner: Node3D): void {
    const clock = runsWhilePaused(owner) ? "all" : "active";
    const t = this.tree;
    for (const e of this.entries.values()) {
      if (e.owner !== null || e.id < since) continue;
      e.owner = owner;
      e.scope = "tree";
      if (e.clock !== clock) {
        e.due += clock === "all" ? t.tick - t.activeTick : t.activeTick - t.tick;
        e.clock = clock;
      }
    }
  }

  /** Cancels everything (the tree ends). */
  cancelAll(): void {
    this.entries.clear();
    this.rafs = [];
  }

  counts(): { timeout: number; interval: number; raf: number; after: number } {
    const c = { timeout: 0, interval: 0, raf: 0, after: 0 };
    for (const e of this.entries.values()) {
      if (e.kind === "timeout" || e.kind === "idle") c.timeout++;
      else if (e.kind === "interval") c.interval++;
      else if (e.kind === "raf") c.raf++;
      else c.after++;
    }
    return c;
  }
}

/** A node's entry whose node is out of the tree: it left (and its code set this after), or it never came in. */
function orphan(tree: SceneTree, e: Entry): boolean {
  return e.scope === "node" && e.owner!.tree !== tree;
}
