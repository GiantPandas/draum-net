import { asEngine, ctx, inGame } from "./harness/context.js";
import { natives } from "./harness/natives.js";
import type { SceneTree } from "./tree.js";

/**
 * The seeded random numbers of a game (sfc32). The same seed gives the same sequence on every machine, which is what
 * makes runs and playtests reproducible. Inside the game page `Math.random` draws from the running tree's generator
 * in game code (see harnessRandom).
 */
export class Random {
  /** Numbers drawn since it was made. */
  draws = 0;
  private a = 0;
  private b = 0;
  private c = 0;
  private d = 0;

  constructor(public readonly seed: number = 1) {
    // splitmix32 spreads the seed over the four words of state.
    let s = seed >>> 0;
    const next = () => {
      s = (s + 0x9e3779b9) | 0;
      let z = s;
      z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
      z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
      return (z ^ (z >>> 16)) >>> 0;
    };
    this.a = next();
    this.b = next();
    this.c = next();
    this.d = next();
    for (let i = 0; i < 12; i++) this.randf();
    this.draws = 0;
  }

  /** A float in [0, 1). */
  randf(): number {
    this.draws++;
    const t = (((this.a + this.b) | 0) + this.d) | 0;
    this.d = (this.d + 1) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.c = (this.c + t) | 0;
    return (t >>> 0) / 4294967296;
  }

  /** A float in [from, to). */
  randfRange(from: number, to: number): number {
    return from + (to - from) * this.randf();
  }

  /** A whole number from `from` to `to`, both included. */
  randiRange(from: number, to: number): number {
    return Math.floor(from + (to - from + 1) * this.randf());
  }

  /** A 32-bit unsigned whole number. */
  randi(): number {
    return Math.floor(this.randf() * 4294967296);
  }

  /** One item of a list. */
  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.randf() * list.length)];
  }

  /** True with the given chance (0 to 1). */
  chance(p: number): boolean {
    return this.randf() < p;
  }

  /** Shuffles a list in place and returns it. */
  shuffle<T>(list: T[]): T[] {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(this.randf() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }
}

/** Module-scope code and the asset and shader builds at boot draw from this seed: the same numbers on every load. */
const BOOT_SEED = 0x1da0011;
let boot: Random | null = null;
let render: { tree: SceneTree; tick: number; rng: Random } | null = null;

/** A draw's stream: one per tree and tick, so a frame draws the same numbers at the same tick in every run. */
function renderStream(tree: SceneTree): Random {
  if (!render || render.tree !== tree || render.tick !== tree.tick) {
    render = { tree, tick: tree.tick, rng: new Random(tree.random.seed ^ Math.imul(tree.tick, 0x9e3779b9)) };
  }
  return render.rng;
}

/**
 * Math.random in the game page: the render stream in a draw, the tree's generator in game code, the boot stream while
 * the game's modules load, the browser's own everywhere else (engine scope, the studio).
 */
export function harnessRandom(): number {
  if (ctx.render) return renderStream(ctx.render).randf();
  if (inGame()) return ctx.tree!.random.randf();
  if (ctx.booting && ctx.engineDepth === 0) return boot!.randf();
  return natives.random();
}

/** Replaces Math.random once per page (at the first boot). */
export function installRandom(): void {
  boot = new Random(BOOT_SEED);
  Math.random = harnessRandom;
}

/** Runs fn with the browser's own Math.random, for work that must not use up the game's numbers: engine scope. */
export const withNativeRandom = asEngine;
