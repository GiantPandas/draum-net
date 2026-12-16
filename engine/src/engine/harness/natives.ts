import { asEngine } from "./context.js";

/**
 * The browser's own clock, timers, frames, fetch, listeners and random numbers, taken when this module loads: before
 * the harness patches the globals at the first boot. Engine code calls these, never the globals, which game code sees
 * patched (game time, game timers, the seeded random numbers). Timer, frame and listener callbacks run in engine scope.
 */

const g = globalThis as typeof globalThis & {
  requestIdleCallback?: (cb: IdleRequestCallback, opts?: IdleRequestOptions) => number;
  cancelIdleCallback?: (id: number) => void;
};

const nativeNow = performance.now.bind(performance);
const NativeDate = Date;
const nativeDateNow = Date.now;
const nativeSetTimeout = g.setTimeout.bind(g);
const nativeClearTimeout = g.clearTimeout.bind(g);
const nativeSetInterval = g.setInterval.bind(g);
const nativeClearInterval = g.clearInterval.bind(g);
const nativeRaf = g.requestAnimationFrame?.bind(g);
const nativeCancelRaf = g.cancelAnimationFrame?.bind(g);
const nativeIdle = g.requestIdleCallback?.bind(g);
const nativeCancelIdle = g.cancelIdleCallback?.bind(g);
const nativeFetch = g.fetch.bind(g);
const nativeAdd = EventTarget.prototype.addEventListener;
const nativeRemove = EventTarget.prototype.removeEventListener;
const nativeRandom = Math.random;
const nativeImageBitmap = g.createImageBitmap?.bind(g);

/** One MessageChannel for every yield: a message round trip runs after every microtask queued before it. */
let channel: MessageChannel | null = null;
const waiting: (() => void)[] = [];

export const natives = {
  /** performance.now. */
  now: (): number => nativeNow(),
  /** Date.now. */
  dateNow: (): number => nativeDateNow(),
  /** The Date constructor. */
  Date: NativeDate,
  setTimeout(fn: () => void, ms?: number): number {
    return nativeSetTimeout(() => asEngine(fn), ms) as unknown as number;
  },
  clearTimeout(id: number): void {
    nativeClearTimeout(id);
  },
  setInterval(fn: () => void, ms: number): number {
    return nativeSetInterval(() => asEngine(fn), ms) as unknown as number;
  },
  clearInterval(id: number): void {
    nativeClearInterval(id);
  },
  raf(fn: (t: number) => void): number {
    return nativeRaf((t) => asEngine(() => fn(t)));
  },
  cancelRaf(id: number): void {
    nativeCancelRaf(id);
  },
  /** requestIdleCallback where the browser has it. */
  idle(fn: (d: IdleDeadline) => void, opts?: IdleRequestOptions): number {
    return nativeIdle!((d) => asEngine(() => fn(d)), opts);
  },
  cancelIdle(id: number): void {
    nativeCancelIdle?.(id);
  },
  fetch: nativeFetch as typeof fetch,
  createImageBitmap: nativeImageBitmap as typeof createImageBitmap,
  /** addEventListener with fn run in engine scope; returns the function that removes it. */
  listen(target: EventTarget, type: string, fn: (e: Event) => void, opts?: AddEventListenerOptions): () => void {
    const wrapper = (e: Event) => asEngine(() => fn(e));
    nativeAdd.call(target, type, wrapper, opts);
    return () => nativeRemove.call(target, type, wrapper, opts);
  },
  /** Math.random. */
  random: nativeRandom,
  /** Resolves after one MessageChannel round trip: every microtask queued before it has run. */
  yieldTask(): Promise<void> {
    if (!channel) {
      channel = new MessageChannel();
      channel.port1.onmessage = () => waiting.shift()?.();
    }
    const c = channel;
    return new Promise((resolve) => {
      waiting.push(resolve);
      c.port2.postMessage(null);
    });
  },
};
