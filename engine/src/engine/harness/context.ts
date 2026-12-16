import type { Engine } from "../engine.js";
import type { Node3D } from "../node.js";
import { locate } from "../trace.js";
import type { SceneTree } from "../tree.js";
import { installClock } from "./clock.js";
import { installIo } from "./io.js";
import { installRandom } from "../random.js";

/**
 * Whose code is running: the engine's, the game's (and which node's), or a draw. The patched globals (clock, timers,
 * frames, loads, Math.random) ask this to decide between the game's version and the browser's.
 *
 * - Game context: a tree runs and no engine scope is on the stack. Hooks, timer callbacks, load deliveries and the code
 *   after an `await` in them all run here, with no scope on the stack or inside asGame.
 * - Engine scope (asEngine): the page API, engine listeners and timers, the physics step. Everything is native inside.
 * - Render scope (asRender): a draw. The clock is the game's; Math.random is a stream of its own per tick.
 */
export const ctx: {
  /** True from the first Engine.start: before it every patched API is native (module scope, top-level await). */
  started: boolean;
  /** True while Engine.boot imports the game's modules and builds its assets and shaders. */
  booting: boolean;
  /** The running tree (SceneTree.activate sets it, dispose clears it). */
  tree: SceneTree | null;
  engineDepth: number;
  /** The node whose code runs now. */
  owner: Node3D | null;
  /** The tree being drawn. */
  render: SceneTree | null;
} = { started: false, booting: false, tree: null, engineDepth: 0, owner: null, render: null };

/**
 * Called around game code when its owner or the code it runs inside is an autoload's (a scene node's signal handler
 * that an autoload's emit runs): enter gets the owner and the owner of the code around it, leave the owner. Leave is
 * called exactly when enter was, even when the node became or stopped being an autoload's meanwhile. A change of the
 * base owner (setBaseOwner) calls enter alone: the code of the old base owner ends there. U7 sets them.
 */
export const scopeHooks: { enter?: (owner: Node3D | null, outer: Node3D | null) => void; leave?: (owner: Node3D | null) => void } = {};

/** Whether each open enterOwner called scopeHooks.enter, so its leaveOwner calls leave the same way. */
const hooked: boolean[] = [];

let installed = false;

/** Patches the globals once per page (the first boot); every boot marks the page as booting. */
export function install(engine: Engine): void {
  ctx.booting = true;
  if (installed) return;
  installed = true;
  installClock();
  installIo(engine);
  installRandom();
}

/** Runs fn as the engine: every patched API is native inside. */
export function asEngine<T>(fn: () => T): T {
  const render = ctx.render;
  ctx.engineDepth++;
  ctx.render = null;
  try {
    return fn();
  } finally {
    ctx.engineDepth--;
    ctx.render = render;
  }
}

/**
 * Runs an async fn as the engine to its end: the code after its awaits, and a module it imports as it evaluates, see
 * every patched API native. Code that runs meanwhile with no scope on the stack counts as the engine's too, so the
 * game must not tick until it ends (Engine.between holds it).
 */
export async function asEngineUntilDone<T>(fn: () => Promise<T>): Promise<T> {
  ctx.engineDepth++;
  try {
    return await fn();
  } finally {
    ctx.engineDepth--;
  }
}

/** Runs fn as game code of `owner` (null: the game, no node), also inside an engine scope. */
export function asGame<T>(owner: Node3D | null, fn: () => T): T {
  const depth = ctx.engineDepth;
  const prev = ctx.owner;
  const render = ctx.render;
  ctx.engineDepth = 0;
  ctx.owner = owner;
  ctx.render = null;
  const hook = !!owner?._autoload || !!prev?._autoload;
  if (hook) scopeHooks.enter?.(owner, prev);
  try {
    return fn();
  } finally {
    if (hook) scopeHooks.leave?.(owner);
    ctx.engineDepth = depth;
    ctx.owner = prev;
    ctx.render = render;
  }
}

/** Runs fn as a draw of `tree`: game time, the render random stream, native timers. */
export function asRender<T>(tree: SceneTree, fn: () => T): T {
  const prev = ctx.render;
  ctx.engineDepth++;
  ctx.render = tree;
  try {
    return fn();
  } finally {
    ctx.engineDepth--;
    ctx.render = prev;
  }
}

/** True when game code runs: a tree has started and no engine scope is on the stack. */
export function inGame(): boolean {
  return ctx.started && ctx.tree !== null && ctx.engineDepth === 0;
}

export function currentOwner(): Node3D | null {
  return ctx.owner;
}

/**
 * Sets the base owner: the owner of the code that runs with no scope on the stack (the code after an await, in a load's
 * delivery window or a timer callback's chain). Only call it with no scope on the stack.
 */
export function setBaseOwner(owner: Node3D | null): void {
  const prev = ctx.owner;
  if (prev === owner) return;
  ctx.owner = owner;
  if (owner?._autoload || prev?._autoload) scopeHooks.enter?.(owner, prev);
}

/**
 * Inside a game scope (asGame), makes `n` the owner for one hook call; returns the owner to put back with leaveOwner.
 * The tree's hook loops use it instead of asGame, which costs a closure per call.
 */
export function enterOwner(n: Node3D): Node3D | null {
  const prev = ctx.owner;
  ctx.owner = n;
  const hook = n._autoload || !!prev?._autoload;
  hooked.push(hook);
  if (hook) scopeHooks.enter?.(n, prev);
  return prev;
}

export function leaveOwner(n: Node3D, prev: Node3D | null): void {
  if (hooked.pop()) scopeHooks.leave?.(n);
  ctx.owner = prev;
}

/** An error made here, with a stack deep enough to reach the game's frame under the engine's own. */
export function stackHere(): Error {
  const V8Error = Error as ErrorConstructor & { stackTraceLimit: number };
  const limit = V8Error.stackTraceLimit;
  V8Error.stackTraceLimit = 40;
  const e = new Error();
  V8Error.stackTraceLimit = limit;
  return e;
}

/** The first frame of a game file in a stack: "scripts/x.js:12:5", or null (a static build has none). */
export function callSite(err: Error = stackHere()): string | null {
  return locate(err).at ?? null;
}
