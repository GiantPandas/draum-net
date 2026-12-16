import * as THREE from "three";
import type { Engine } from "../engine.js";
import type { InputEvent } from "../input.js";
import type { Node3D } from "../node.js";
import type { SceneTree } from "../tree.js";
import { asEngine, asGame, callSite, ctx, currentOwner, inGame, setBaseOwner, stackHere } from "./context.js";
import { natives } from "./natives.js";

/**
 * Tracked loads. In game code fetch, three's ImageLoader (TextureLoader, and through fetch GLTFLoader, FileLoader and
 * the rest), createImageBitmap, decodeAudioData and img.decode() start at once, but their results are held back and
 * handed over at a tick boundary. So the code after an `await` of a load runs at the same tick in every run: before
 * the next tick headless (ticks wait for loads, which arrive in the order they were asked for), at a recorded tick in
 * a replay, at the first boundary after the load finished in live play (and that tick is recorded). Live, a load still
 * on its way holds back none of the loads after it: a slow request (a score report) does not stop a level loading.
 *
 * Ticks wait for tracked loads, never for ready() or timers. Before the first start, and in engine scope, every one
 * of these is the browser's own.
 */

/**
 * A load delivery of a recording: the `count` oldest loads not yet delivered ([tick, "io", count]), or the load with
 * the issue number `seq` ([tick, "io:<seq>", 1], when live play delivered it out of issue order). `after` device
 * entries of the tick came before it in the recording. `start`: a delivery of the start that made the tree
 * ([0, "io:start", count]), recorded when device events came during the start.
 */
export interface Delivery {
  after: number;
  seq: number | null;
  count: number;
  start: boolean;
}

/**
 * `recorded` covers the boundaries up to `until`, the recording's last tick (without it, every boundary); later ones
 * deliver every load, as `all` does (a replay run on past its recording). At a boundary it makes the deliveries of
 * `byTick` in their order, and sends the tick's device entries that came between them (devicesHook).
 */
export type Policy = { kind: "all" } | { kind: "live" } | { kind: "recorded"; byTick: Map<number, Delivery[]>; until?: number };

/**
 * Sends the device entries of a replayed tick up to the n-th (devices.ts fills it in): an entry recorded after a
 * delivery reaches the game after that delivery, as it did live.
 */
export const devicesHook: { upTo(tree: SceneTree, n: number): Promise<void> } = { upTo: async () => {} };

interface Op {
  /** `fetch("data/level.json")` or `load of "models/crate.glb"`: how messages name it. */
  label: string;
  /** What the watchdog names: the URL in quotes, or the API. */
  what: string;
  /** A fetch the game called itself (not one a loader made). */
  byFetch: boolean;
  /** The URL relative to the game folder, when it is in it. */
  path: string | null;
  url: string | null;
  owner: Node3D | null;
  tree: SceneTree;
  /** Its issue number in its tree: 0, 1, 2 … from the tree's start. */
  seq: number;
  /** Where the game asked for it. */
  at: Error;
  state: "pending" | "done" | "failed";
  value?: unknown;
  error?: unknown;
  /** Hands the result to the game (resolves its promise or calls its callback). */
  deliver(op: Op): void;
  started: number;
  /** A failed request that never reached a server (fetch's TypeError, an image's error event). */
  network?: boolean;
  status?: number;
}

const TIMEOUT_MS = 10000;

/** The loads of the running tree, in issue order (a new start drops the old tree's). */
let ops: Op[] = [];
/** How many loads each tree has issued. */
const issued = new WeakMap<SceneTree, number>();
/** The settles waiting for a load to finish (two can wait at once: a start's, and the tick its tree replaced). */
const waiting = new Set<() => void>();
let headless = false;
/** The engine of the page: a start reads its load policy. */
let engineOf: Engine | null = null;

function wakeAll() {
  for (const wake of [...waiting]) wake();
}

function finish(op: Op, state: "done" | "failed", v: unknown) {
  if (op.state !== "pending") return;
  op.state = state;
  if (state === "done") op.value = v;
  else op.error = v;
  wakeAll();
}

/** Adds an op whose result `run` produces; `deliver` hands it to the game. */
function add(op: Omit<Op, "state" | "started" | "tree" | "seq" | "at" | "owner">, run: () => Promise<unknown>): Op {
  const tree = ctx.tree!;
  const seq = issued.get(tree) ?? 0;
  issued.set(tree, seq + 1);
  const full: Op = { ...op, owner: currentOwner(), tree, seq, at: stackHere(), state: "pending", started: natives.now() };
  ops.push(full);
  let p: Promise<unknown>;
  try {
    p = asEngine(run);
  } catch (e) {
    p = Promise.reject(e);
  }
  p.then(
    (v) => finish(full, "done", v),
    (e) => finish(full, "failed", e),
  );
  return full;
}

function promised<T>(op: Omit<Op, "state" | "started" | "tree" | "seq" | "at" | "owner" | "deliver">, run: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    add({ ...op, deliver: (o) => (o.state === "done" ? resolve(o.value as T) : reject(o.error)) }, run);
  });
}

/** The URL's path in the game folder (the page's base: `/g/<gen>/` when served, the build's root), or null. */
function gamePath(url: string): string | null {
  const base = new URL(".", document.baseURI).href;
  const abs = new URL(url, document.baseURI).href;
  return abs.startsWith(base) ? decodeURIComponent(abs.slice(base.length).replace(/[?#].*$/, "")) : null;
}

function describe(url: string, loader: boolean): Pick<Op, "label" | "what" | "path" | "url" | "byFetch"> {
  const path = gamePath(url);
  const what = `"${path ?? url}"`;
  return { label: loader ? `load of ${what}` : `fetch(${what})`, what, path, url, byFetch: !loader }; // native-ok: label text
}

/** The first frame under the patched function is three's (a loader), not the game's. */
function fromLoader(at: Error): boolean {
  const stack = at.stack ?? "";
  const three = stack.search(/\/lib\/three\//);
  const game = stack.search(/\/g\/\d+\//);
  return three >= 0 && (game < 0 || three < game);
}

/** A copy of a response whose body is already read, so body reads resolve in microtasks. */
async function buffered(res: Response): Promise<Response> {
  // an opaque response (no-cors) has no body to read and cannot be rebuilt
  if (res.type === "opaque" || res.type === "opaqueredirect") return res;
  const nullBody = res.status === 204 || res.status === 205 || res.status === 304;
  const body = nullBody ? null : await res.arrayBuffer();
  const out = new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  for (const k of ["url", "redirected", "type", "ok"] as const) Object.defineProperty(out, k, { value: res[k], enumerable: true });
  return out;
}

/** load-404 and load-blocked, at the game's site of the load. */
function reportLoad(op: Op, tree: SceneTree) {
  const at = callSite(op.at);
  const where = at ? ` at ${at}` : "";
  if (op.status === 404 && op.path !== null) {
    const hint = op.byFetch ? " (relative URLs resolve against the game folder)" : "";
    tree._warn(`${op.label} got 404${where}: the game folder has no ${op.path}${hint}`, op.owner ?? undefined, { rule: "load-404", at: at ?? undefined });
  } else if (op.network && headless && op.url !== null && op.path === null && new URL(op.url, document.baseURI).origin !== location.origin) {
    tree._warn(`load of ${op.what} was blocked${where}: headless runs reach only the game folder; copy the file into it`, op.owner ?? undefined, {
      rule: "load-blocked",
      at: at ?? undefined,
    });
  }
}

async function deliver(op: Op, tree: SceneTree) {
  reportLoad(op, tree);
  // the code after the game's await runs in the yield below: it belongs to the node that asked
  setBaseOwner(op.owner);
  try {
    asGame(op.owner, () => op.deliver(op));
  } catch (e) {
    const at = callSite(op.at);
    tree._error(e, op.owner, `the result of the ${op.label}${at ? ` from ${at}` : ""}`);
  }
  await natives.yieldTask();
  setBaseOwner(null);
}

/** Fails the loads pending for 10 s of wall time; returns the time to the next deadline, or null when none is pending. */
function watchdog(tree: SceneTree): number | null {
  const now = natives.now();
  let next: number | null = null;
  for (const op of ops) {
    if (op.state !== "pending") continue;
    const left = op.started + TIMEOUT_MS - now;
    if (left > 0) {
      next = next === null ? left : Math.min(next, left);
      continue;
    }
    finish(op, "failed", new Error("load timed out after 10 s"));
    const at = callSite(op.at);
    tree._error(new Error(`a load did not finish in 10 s: ${op.what}${at ? ` from ${at}` : ""}; the run went on without it`), op.owner, undefined, { rule: "load-timeout", at: at ?? undefined });
  }
  return next;
}

/** Resolves when a load finishes, the tree is replaced, or at the next watchdog deadline. */
function changed(tree: SceneTree): Promise<void> {
  return new Promise((resolve) => {
    let timer = 0;
    const wake = () => {
      waiting.delete(wake);
      if (timer) natives.clearTimeout(timer);
      resolve();
    };
    waiting.add(wake);
    const next = watchdog(tree);
    if (!waiting.has(wake)) return;
    if (next === null) wake();
    else timer = natives.setTimeout(wake, next + 1);
  });
}

/** Records a delivery: one more on the entry of its kind just before it (no device entry between), or a new entry. */
function note(rec: InputEvent[], tick: number, name: string) {
  const last = rec[rec.length - 1];
  // a new array: a recording taken before shares the old one
  if (last && last[0] === tick && last[1] === name && (name === "io" || name === "io:start")) rec[rec.length - 1] = [tick, name, last[2] + 1];
  else rec.push([tick, name, 1]);
}

/**
 * Delivers at the boundary before tree.tick (phase "tick"), or before the first tick (phase "start": every load the
 * start began). Each delivery is recorded as it is made, so a device event that comes after it is recorded after it.
 */
async function run(tree: SceneTree, policy: Policy, phase: "tick" | "start"): Promise<number> {
  const recorded = policy.kind === "recorded" && tree.tick <= (policy.until ?? Infinity) ? policy : null;
  // a start that replaces the tree ends this settle: io.drop took the tree's loads, and the new tree settles its own
  const current = () => ctx.tree === tree;
  const rec = tree.input.recording;
  let delivered = 0;
  const give = async (op: Op) => {
    const i = ops.indexOf(op);
    ops.splice(i, 1);
    delivered++;
    // the oldest one: a count, as every mode records it; otherwise its issue number
    note(rec, tree.tick, phase === "start" ? "io:start" : i === 0 ? "io" : `io:${op.seq}`);
    await deliver(op, tree);
  };
  /** Delivers the n oldest as each finishes; returns how many, fewer when none is left to wait for. */
  const oldest = async (n: number) => {
    let k = 0;
    for (;;) {
      await natives.yieldTask();
      while (current() && k < n && ops.length && ops[0].state !== "pending") {
        await give(ops[0]);
        k++;
      }
      if (!current() || ops.length === 0 || k >= n) return k;
      await changed(tree);
    }
  };
  /** Delivers the load with this issue number once it finishes (none: this run never asked for it). */
  const picked = async (seq: number) => {
    for (;;) {
      await natives.yieldTask();
      const op = current() ? ops.find((o) => o.seq === seq) : undefined;
      if (!op) return;
      if (op.state !== "pending") return give(op);
      await changed(tree);
    }
  };

  // a replay makes the recorded deliveries in order, each once (a boundary can settle twice: the end of an advance,
  // then the tick), with the device entries recorded between them
  const list = recorded?.byTick.get(tree.tick) ?? [];
  if (phase === "start") {
    while (list[0]?.start && current()) {
      const d = list.shift()!;
      await devicesHook.upTo(tree, d.after);
      await oldest(d.count);
    }
    await oldest(Infinity);
    // the start's deliveries place the device events that came during it; with none, they say nothing
    if (rec.every(([, name]) => name === "io:start")) rec.length = 0;
    return delivered;
  }
  if (recorded) {
    // the code after the awaits of the step before runs first, as in every mode
    await natives.yieldTask();
    while (list.length && current()) {
      const d = list[0];
      await devicesHook.upTo(tree, d.after);
      if (d.seq !== null) await picked(d.seq);
      else {
        const k = await oldest(d.count);
        // the rest are not asked for yet: the next settle of this boundary goes on from here
        if (k < d.count) {
          d.count -= k;
          return delivered;
        }
      }
      list.shift();
    }
    await devicesHook.upTo(tree, Infinity);
    return delivered;
  }
  if (policy.kind === "live") {
    await natives.yieldTask();
    // every load that has finished, in issue order: one still on its way holds back none after it
    for (let op = ops.find((o) => o.state !== "pending"); op && current(); op = ops.find((o) => o.state !== "pending")) await give(op);
    return delivered;
  }
  await oldest(Infinity);
  return delivered;
}

export const io = {
  track<T>(label: string, owner: Node3D | null, start: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const op = add({ label, what: label, path: null, url: null, byFetch: false, deliver: (o) => (o.state === "done" ? resolve(o.value as T) : reject(o.error)) }, start);
      op.owner = owner;
    });
  },
  /** Delivers per the policy at the boundary before tree.tick, and records the deliveries. Returns how many were delivered. */
  settle(tree: SceneTree, policy: Policy): Promise<number> {
    return run(tree, policy, "tick");
  },
  /**
   * Until nothing is pending (the end of a start): every mode waits here. A replay first makes the start's recorded
   * deliveries, with the device entries that came between them.
   */
  async settleAll(tree: SceneTree): Promise<void> {
    await run(tree, engineOf?.loadPolicy ?? { kind: "all" }, "start");
  },
  pending(): number {
    return ops.length;
  },
  /** A start replaced the tree: its loads are dropped (their nodes are gone), and a settle waiting on them returns. */
  drop(tree: SceneTree): void {
    ops = ops.filter((o) => o.tree !== tree);
    wakeAll();
  },
};

/** Patches fetch, ImageLoader.load, createImageBitmap, decodeAudioData and img.decode() (once per page). */
export function installIo(engine: Engine): void {
  headless = engine.mode === "headless";
  engineOf = engine;
  const g = globalThis as unknown as Record<string, unknown>;

  g.fetch = function fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> { // native-ok: the patch
    if (!inGame()) return natives.fetch(input, init);
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let op!: Op;
    const p = new Promise<Response>((resolve, reject) => {
      op = add(
        { ...describe(url, false), deliver: (o) => (o.state === "done" ? resolve(o.value as Response) : reject(o.error)) },
        () =>
          natives.fetch(input, init).then(
            (res) => {
              op.status = res.status;
              return buffered(res);
            },
            (e) => {
              op.network = true;
              throw e;
            },
          ),
      );
    });
    if (fromLoader(op.at)) Object.assign(op, describe(url, true));
    return p;
  };

  const imageLoad = THREE.ImageLoader.prototype.load;
  // the native load reports to this manager, which calls nothing: the game's manager hears of the image at delivery
  const quiet = new THREE.LoadingManager();
  THREE.ImageLoader.prototype.load = function load(this: THREE.ImageLoader, url, onLoad, onProgress, onError) {
    if (!inGame()) return imageLoad.call(this, url, onLoad, onProgress, onError);
    // a finished image in THREE.Cache: three's own setTimeout(0), which fires on the next tick
    const resolved = this.manager.resolveURL(this.path !== undefined ? this.path + url : url);
    const cached = THREE.Cache.get(`image:${resolved}`) as HTMLImageElement | undefined;
    if (cached?.complete === true) return imageLoad.call(this, url, onLoad, onProgress, onError);
    // the loader as the native load sees it: the URL already resolved, and the quiet manager
    const native = Object.create(this, { path: { value: "" }, manager: { value: quiet } }) as THREE.ImageLoader;
    // as in three: an image already loading for another call is not an item of the manager
    const manager = cached ? null : this.manager;
    manager?.itemStart(resolved);
    let result!: HTMLImageElement;
    const op: Op = add(
      {
        ...describe(resolved, true),
        // in three's order: the callback, then the manager
        deliver: (o) => {
          if (o.state === "done") onLoad?.(o.value as HTMLImageElement);
          else {
            onError?.(o.error);
            manager?.itemError(resolved);
          }
          manager?.itemEnd(resolved);
        },
      },
      () =>
        new Promise((resolve, reject) => {
          result = imageLoad.call(native, resolved, resolve, onProgress, (e) => {
            // an image error has no status: the resource timing entry has it when a server answered
            const entry = performance.getEntriesByName(new URL(resolved, document.baseURI).href).at(-1) as PerformanceResourceTiming | undefined;
            if (entry?.responseStatus) op.status = entry.responseStatus;
            else op.network = true;
            reject(e);
          });
        }),
    );
    return result;
  };

  g.createImageBitmap = function createImageBitmap(...args: unknown[]) {
    const call = () => (natives.createImageBitmap as (...a: unknown[]) => Promise<ImageBitmap>)(...args);
    if (!inGame()) return call();
    return promised({ label: "createImageBitmap", what: "createImageBitmap", path: null, url: null, byFetch: false }, call);
  };

  const decode = BaseAudioContext.prototype.decodeAudioData;
  BaseAudioContext.prototype.decodeAudioData = function decodeAudioData(this: BaseAudioContext, data: ArrayBuffer, ok?: DecodeSuccessCallback | null, err?: DecodeErrorCallback | null) {
    if (!inGame()) return decode.call(this, data, ok, err);
    const p = promised({ label: "decodeAudioData", what: "decodeAudioData", path: null, url: null, byFetch: false }, () => decode.call(this, data));
    if (ok || err) p.then((b) => ok?.(b), (e) => err?.(e));
    return p;
  };

  const imgDecode = HTMLImageElement.prototype.decode;
  HTMLImageElement.prototype.decode = function decode(this: HTMLImageElement) {
    if (!inGame()) return imgDecode.call(this);
    return promised({ label: "img.decode()", what: "img.decode()", path: null, url: null, byFetch: false }, () => imgDecode.call(this));
  };
}
