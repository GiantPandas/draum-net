import { ctx, inGame } from "./context.js";
import { natives } from "./natives.js";
import { FIRST_ID } from "./scheduler.js";

/**
 * One game clock. In game code (and in draws) performance.now() is tree.time × 1000, Date.now() and new Date() are
 * EPOCH plus that, and setTimeout, setInterval, requestAnimationFrame and requestIdleCallback go to the tree's
 * scheduler, so they fire on ticks. THREE.Clock and THREE.Timer read performance.now and follow. Outside game code
 * (before the first start, in the engine) they are the browser's own.
 */

/** What new Date() gives at game time 0. */
export const EPOCH = Date.UTC(2026, 0, 1);

const BUSY_LIMIT = 100000;
const BUSY_MESSAGE =
  "performance.now() is game time and does not move inside a tick, so this loop never ends. Wait with this.after(seconds, fn), setTimeout or a Timer node"; // native-ok: message text
const STRING_TIMER = "setTimeout with a string of code is not supported: pass a function";

/** Clock reads by game code since the last task: a loop that waits on the clock runs them up within one tick. */
let reads = 0;
const resetReads = () => (reads = 0);

/** Game milliseconds for game code and draws; null elsewhere. */
function gameMs(): number | null {
  if (ctx.render) return ctx.render.time * 1000;
  if (!inGame()) return null;
  if (reads++ === 0) queueMicrotask(resetReads);
  if (reads > BUSY_LIMIT) {
    reads = 0;
    throw new Error(BUSY_MESSAGE);
  }
  return ctx.tree!.time * 1000;
}

function now(): number {
  return gameMs() ?? natives.now();
}

function dateNow(): number {
  const ms = gameMs();
  return ms === null ? natives.dateNow() : EPOCH + ms;
}

function handler(fn: unknown): Function {
  if (typeof fn !== "function") throw new TypeError(STRING_TIMER);
  return fn;
}

function scheduler() {
  return ctx.tree!.scheduler;
}

/** A clear with a scheduler id goes to the running tree (a no-op for an id of another tree); smaller ids are the browser's. */
function clearWith(native: (id: number) => void) {
  return (id?: number) => {
    if (typeof id === "number" && id >= FIRST_ID) ctx.tree?.scheduler.cancel(id);
    else if (id !== undefined) native(id);
  };
}

export function installClock(): void {
  const g = globalThis as unknown as Record<string, unknown>;
  Object.defineProperty(performance, "now", { value: now, writable: true, configurable: true });

  const NativeDate = natives.Date;
  g.Date = new Proxy(NativeDate, {
    construct(target, args, newTarget) {
      if (args.length === 0) {
        const ms = gameMs();
        if (ms !== null) return Reflect.construct(target, [EPOCH + ms], newTarget);
      }
      return Reflect.construct(target, args, newTarget);
    },
    apply(target, self, args) {
      const ms = gameMs();
      return ms === null ? Reflect.apply(target, self, args) : new NativeDate(EPOCH + ms).toString();
    },
    get(target, key, receiver) {
      return key === "now" ? dateNow : Reflect.get(target, key, receiver);
    },
  });

  g.setTimeout = function setTimeout(fn: unknown, ms = 0, ...args: unknown[]) { // native-ok: the patch
    const f = handler(fn);
    if (inGame()) return scheduler().add("timeout", f, Number(ms) / 1000 || 0, args);
    return natives.setTimeout(() => f(...args), ms);
  };
  g.setInterval = function setInterval(fn: unknown, ms = 0, ...args: unknown[]) { // native-ok: the patch
    const f = handler(fn);
    if (inGame()) return scheduler().add("interval", f, Number(ms) / 1000 || 0, args);
    return natives.setInterval(() => f(...args), ms);
  };
  g.clearTimeout = clearWith(natives.clearTimeout);
  g.clearInterval = clearWith(natives.clearInterval);
  g.requestAnimationFrame = function requestAnimationFrame(cb: FrameRequestCallback) { // native-ok: the patch
    const f = handler(cb);
    if (inGame()) return scheduler().add("raf", f, 0);
    return natives.raf((t) => f(t));
  };
  g.cancelAnimationFrame = clearWith(natives.cancelRaf);
  g.requestIdleCallback = function requestIdleCallback(cb: IdleRequestCallback, opts?: IdleRequestOptions) { // native-ok: the patch
    const f = handler(cb);
    if (inGame()) return scheduler().add("idle", () => f({ didTimeout: false, timeRemaining: () => 1 }), 0);
    return natives.idle((d) => f(d), opts);
  };
  g.cancelIdleCallback = clearWith(natives.cancelIdle);
}
