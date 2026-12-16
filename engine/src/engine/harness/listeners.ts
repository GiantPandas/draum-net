import type { Node3D } from "../node.js";
import type { SceneTree } from "../tree.js";
import { asGame, callSite, ctx, currentOwner, inGame, stackHere } from "./context.js";
import { natives } from "./natives.js";
import type { Scope } from "./scheduler.js";

/**
 * DOM event listeners that game code adds (`window.addEventListener('keydown', …)`, a pointer handler on the canvas,
 * the listeners of an OrbitControls) belong to the node whose code added them.
 *
 * The rule for everything a game starts: repeating things (setInterval, requestAnimationFrame loops, event listeners,
 * signal connections) belong to the node that made them and stop when it leaves the tree. One-shots (setTimeout,
 * tree.after) belong to the scene: they fire after their node is freed, and a scene change cancels them.
 * `this.after(seconds, fn)` belongs to its node. Autoloads keep everything until the tree ends.
 *
 * So a listener added by a node is removed when the node leaves the tree, one added with no node (ownerless game code)
 * at the next scene change, and one an autoload added when the tree ends. One added by the code of a node that has left
 * already (a one-shot of a freed player: "game over, press a key") belongs to the scene, like the one-shot. A listener
 * added outside game code (module scope, before the first start, the engine) is the browser's own and lasts as long as
 * the page. `on…` properties (`window.onkeydown = …`) are left alone: assigning one replaces the last, so they cannot
 * pile up.
 */

export interface ListenerRecord {
  target: EventTarget;
  type: string;
  /** What the game passed: a function or an object with handleEvent. */
  fn: EventListenerOrEventListenerObject;
  capture: boolean;
  /** The function the browser calls: it runs fn as its owner's code. */
  wrapper: (this: EventTarget, e: Event) => void;
  owner: Node3D | null;
  scope: Scope;
  /** Where it was added (the stack is read only when the listener throws). */
  at: Error;
  tree: SceneTree;
  /** Its place in the order game listeners were added (see listenerMark). */
  n: number;
  /** Removes the abort listener of its `signal` option. */
  unabort?: () => void;
  /** How its tree's list holds it. */
  ref: WeakRef<ListenerRecord>;
}

const nativeAdd = EventTarget.prototype.addEventListener;
const nativeRemove = EventTarget.prototype.removeEventListener;

/**
 * Each tree's listeners, held weakly: the target holds its listener's record (through the wrapper the browser holds),
 * so a listener on an element the game let go goes with the element.
 */
const byTree = new WeakMap<SceneTree, Set<WeakRef<ListenerRecord>>>();
/** Takes the records the garbage collector took out of their tree's list. */
const reaper = new FinalizationRegistry<{ set: Set<WeakRef<ListenerRecord>>; ref: WeakRef<ListenerRecord> }>(({ set, ref }) => set.delete(ref));
/** A target's wrapped listeners, by type and capture, then by what the game passed: how removeEventListener finds one. */
const wrapped = new WeakMap<EventTarget, Map<string, Map<EventListenerOrEventListenerObject, ListenerRecord>>>();

const keyOf = (type: string, capture: boolean) => (capture ? "c:" : "b:") + type;
const captureOf = (opts?: boolean | EventListenerOptions) => (typeof opts === "boolean" ? opts : !!opts?.capture);

function find(target: EventTarget, type: string, fn: EventListenerOrEventListenerObject, capture: boolean): ListenerRecord | undefined {
  return wrapped.get(target)?.get(keyOf(type, capture))?.get(fn);
}

let installed = false;
/** How many game listeners were added on this page. */
let made = 0;

/** A mark: listeners added from now on have this n or a larger one. */
export function listenerMark(): number {
  return made;
}

/** Patches addEventListener and removeEventListener once per page (the first SceneTree does it). */
export function installListeners(): void {
  if (installed) return;
  installed = true;
  EventTarget.prototype.addEventListener = function (
    this: EventTarget,
    type: string,
    fn: EventListenerOrEventListenerObject | null,
    opts?: boolean | AddEventListenerOptions,
  ) {
    if (!fn || !inGame()) return nativeAdd.call(this, type, fn, opts);
    // a bare addEventListener(…) call has no this: the window's
    add(this ?? globalThis, type, fn, opts);
  };
  EventTarget.prototype.removeEventListener = function (
    this: EventTarget,
    type: string,
    fn: EventListenerOrEventListenerObject | null,
    opts?: boolean | EventListenerOptions,
  ) {
    const rec = fn ? find(this ?? globalThis, type, fn, captureOf(opts)) : undefined;
    if (rec) drop(rec);
    else nativeRemove.call(this, type, fn, opts);
  };
}

function add(target: EventTarget, type: string, fn: EventListenerOrEventListenerObject, opts?: boolean | AddEventListenerOptions) {
  const capture = captureOf(opts);
  // the browser adds a listener once per target, type, function and capture
  if (find(target, type, fn, capture)) return;
  const o = typeof opts === "object" ? opts : undefined;
  if (o?.signal?.aborted) return;
  const owner = currentOwner();
  const rec: ListenerRecord = {
    target,
    type,
    fn,
    capture,
    wrapper: function (this: EventTarget, e: Event) {
      // the browser removed a once listener as it fired
      if (o?.once) forget(rec);
      // like a node's timer, a node's listener does not run once the node is out of the tree (it left in this tick,
      // and the cleanup at its end has not run yet)
      if (rec.scope === "node" && rec.owner!.tree !== rec.tree) return drop(rec);
      run(rec, this, e);
    },
    owner,
    scope: scopeOf(owner),
    at: stackHere(),
    tree: ctx.tree!,
    n: made++,
    ref: null!,
  };
  rec.ref = new WeakRef(rec);
  nativeAdd.call(target, type, rec.wrapper, opts);
  let byKey = wrapped.get(target);
  if (!byKey) wrapped.set(target, (byKey = new Map()));
  const key = keyOf(type, capture);
  let byFn = byKey.get(key);
  if (!byFn) byKey.set(key, (byFn = new Map()));
  byFn.set(fn, rec);
  let set = byTree.get(rec.tree);
  if (!set) byTree.set(rec.tree, (set = new Set()));
  set.add(rec.ref);
  reaper.register(rec, { set, ref: rec.ref });
  // the browser removes it when the signal aborts
  if (o?.signal) rec.unabort = natives.listen(o.signal, "abort", () => forget(rec));
}

/**
 * The lifetime of what `owner`'s code makes: an autoload's lasts as long as the tree, a node's until it leaves. With no
 * owner, or an owner that has left the tree already (its one-shot runs), it belongs to the scene.
 */
export function scopeOf(owner: Node3D | null): Scope {
  if (!owner || owner.tree !== ctx.tree) return "scene";
  return owner._autoload ? "tree" : "node";
}

/** Runs the game's listener as its owner's code; an error goes to the tree with where the listener was added. */
function run(rec: ListenerRecord, self: EventTarget, e: Event) {
  asGame(rec.owner, () => {
    try {
      const r: unknown = typeof rec.fn === "function" ? rec.fn.call(self, e) : rec.fn.handleEvent(e);
      rec.tree._settle(r, rec.owner, context(rec));
    } catch (err) {
      rec.tree._error(err, rec.owner, context(rec));
    }
  });
}

/** "a keydown listener added at scripts/x.js:9:5 by Probe": the `during` of its errors. */
function context(rec: ListenerRecord): string {
  const site = callSite(rec.at);
  let s = `a ${rec.type} listener` + (site ? ` added at ${site}` : "");
  const o = rec.owner;
  if (o) {
    s += ` by ${o.name || o.constructor.name}`;
    if (o.tree !== rec.tree && o._leftAt !== null) s += `, which left the tree at ${o._leftAt.toFixed(3)} s`;
  }
  return s;
}

/** Forgets a record whose listener the browser no longer has. */
function forget(rec: ListenerRecord) {
  const byKey = wrapped.get(rec.target);
  const key = keyOf(rec.type, rec.capture);
  const byFn = byKey?.get(key);
  if (byFn?.get(rec.fn) === rec) {
    byFn.delete(rec.fn);
    if (!byFn.size) byKey!.delete(key);
  }
  byTree.get(rec.tree)?.delete(rec.ref);
  rec.unabort?.();
  rec.unabort = undefined;
}

/** Removes a listener from its target and forgets it. */
function drop(rec: ListenerRecord) {
  nativeRemove.call(rec.target, rec.type, rec.wrapper, rec.capture);
  forget(rec);
}

/** Gives the ownerless listeners added since `since` (a mark) to an autoload: its constructor added them. */
export function adoptListeners(tree: SceneTree, since: number, owner: Node3D): void {
  for (const rec of records(tree)) {
    if (rec.owner !== null || rec.n < since) continue;
    rec.owner = owner;
    rec.scope = "tree";
  }
}

/** Removes the tree's listeners that `test` picks; returns how many. */
export function dropListeners(tree: SceneTree, test: (r: ListenerRecord) => boolean): number {
  let n = 0;
  for (const rec of records(tree)) {
    if (!test(rec)) continue;
    drop(rec);
    n++;
  }
  return n;
}

/** The tree's listeners that are still there. */
function records(tree: SceneTree): ListenerRecord[] {
  const out: ListenerRecord[] = [];
  for (const ref of byTree.get(tree) ?? []) {
    const rec = ref.deref();
    if (rec) out.push(rec);
  }
  return out;
}
