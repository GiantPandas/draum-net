import * as THREE from "three";
import { isKeyCode, KEY_CODE_EXAMPLES } from "./device-names.js";
import { getEngine, type Engine } from "./engine.js";
import { clickEntries, stageIds } from "./harness/devices.js";
import { io } from "./harness/io.js";
import { natives } from "./harness/natives.js";
import { timeline } from "./hash.js";
import { ScriptedInput, type InputEvent } from "./input.js";
import { notableNodes } from "./inspect.js";
import { texturesLoaded } from "./literals.js";
import { Node3D } from "./node.js";
import type { Recording } from "./page.js";
import { locate, type ErrorRecord } from "./trace.js";
import type { SceneTree } from "./tree.js";

/**
 * Playtests: `import { test } from 'draum/test'` in `playtests/*.test.js`. Each test gets the game started fresh
 * (the main scene, the game's seed); `t.start()` starts it another way. Time only moves when the test says: `wait`,
 * `until`, or `ticks`, as fast as the machine goes. What the test and the game log (`t.log`, `print`, `console.log`,
 * warnings and errors) is kept with the test's result, at the game time it was logged.
 */

export type TestFn = (t: TestContext) => void | Promise<void>;

/** A test's options: `storage` is written to localStorage before its first start (each test's page starts empty). */
export interface TestOptions {
  storage?: Record<string, string>;
}

interface Registered {
  name: string;
  fn: TestFn;
  storage?: Record<string, string>;
  skip?: boolean;
  only?: boolean;
}

const registered: Registered[] = [];

/** test(name, fn) or test(name, { storage }, fn). */
function add(name: string, a: TestOptions | TestFn, b: TestFn | undefined, extra: { skip?: boolean; only?: boolean }) {
  const [opts, fn] = typeof a === "function" ? [{}, a] : [a, b!];
  registered.push({ name, fn, ...(opts.storage ? { storage: opts.storage } : {}), ...extra });
}

export function test(name: string, fn: TestFn): void;
export function test(name: string, opts: TestOptions, fn: TestFn): void;
export function test(name: string, a: TestOptions | TestFn, b?: TestFn) {
  add(name, a, b, {});
}
test.skip = (name: string, a: TestOptions | TestFn, b?: TestFn) => add(name, a, b, { skip: true });
test.only = (name: string, a: TestOptions | TestFn, b?: TestFn) => add(name, a, b, { only: true });

/**
 * Thrown by every t.* call once a replay of a test trace reached its stop point (see --replay of a test's trace): the
 * game holds there for the job to look at. A test that catches it gets it again from its next t.* call.
 */
export class ReplayStop extends Error {
  constructor() {
    super("the replay stopped here");
    this.name = "ReplayStop";
  }
}

/** Where a replay of a test trace stops: the start (1 for the first) and the tick in it. */
export interface StopAt {
  start: number;
  tick: number;
}

type NotableNodes = ReturnType<typeof notableNodes>;

/** A failed expectation or a condition that did not come true in time. */
export class TestFailure extends Error {
  constructor(
    message: string,
    /** The notable nodes when it failed (an `until` that gave up). */
    readonly state?: NotableNodes,
  ) {
    super(message);
    this.name = "TestFailure";
  }
}

/** A line the test or the game logged, at the game time of the start it was logged in. */
export interface LogLine {
  t: number;
  text: string;
  /** console.warn / console.error (the game's warnings and errors come this way too); none for logs and prints. */
  level?: "info" | "debug" | "warn" | "error";
}

const MAX_LOG = 2000;

/** Log arguments as text: strings as they are, vectors as (x, y, z), nodes by name, errors by message, the rest as JSON. */
function logText(args: unknown[]): string {
  const parts: string[] = [];
  for (const a of args) {
    if (typeof a === "string") parts.push(a);
    else if (a instanceof Error) {
      // the engine logs a game error as its text first, then the error: the message once is enough
      if (!parts.some((p) => p.includes(a.message))) parts.push(`${a.name}: ${a.message}`);
    } else if (a instanceof THREE.Vector3) parts.push(`(${[a.x, a.y, a.z].map((x) => Math.round(x * 1000) / 1000).join(", ")})`);
    else if (a instanceof Node3D) parts.push(a.name || a.type);
    else parts.push(show(a));
  }
  return parts.join(" ");
}

function show(v: unknown): string {
  if (typeof v === "string") return JSON.stringify(v);
  try {
    const s = JSON.stringify(v, (_k, x) => (typeof x === "number" ? Math.round(x * 1000) / 1000 : x && typeof x === "object" && "isVector3" in x ? [x.x, x.y, x.z] : x));
    return s === undefined ? String(v) : s.length > 200 ? s.slice(0, 200) + "…" : s;
  } catch {
    return String(v);
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  return show(a) === show(b);
}

class Expect {
  constructor(
    private value: unknown,
    private negate = false,
  ) {}
  get not() {
    return new Expect(this.value, !this.negate);
  }
  private check(ok: boolean, what: string) {
    if (ok === this.negate) throw new TestFailure(`expected ${show(this.value)} ${this.negate ? "not " : ""}${what}`);
  }
  toBe(x: unknown) {
    this.check(Object.is(this.value, x), `to be ${show(x)}`);
  }
  toEqual(x: unknown) {
    this.check(deepEqual(this.value, x), `to equal ${show(x)}`);
  }
  toBeGreaterThan(x: number) {
    this.check((this.value as number) > x, `to be greater than ${x}`);
  }
  toBeGreaterThanOrEqual(x: number) {
    this.check((this.value as number) >= x, `to be at least ${x}`);
  }
  toBeLessThan(x: number) {
    this.check((this.value as number) < x, `to be less than ${x}`);
  }
  toBeLessThanOrEqual(x: number) {
    this.check((this.value as number) <= x, `to be at most ${x}`);
  }
  toBeCloseTo(x: number, digits = 2) {
    this.check(Math.abs((this.value as number) - x) < Math.pow(10, -digits) / 2, `to be close to ${x} (${digits} digits)`);
  }
  toBeTruthy() {
    this.check(!!this.value, "to be truthy");
  }
  toBeFalsy() {
    this.check(!this.value, "to be falsy");
  }
  toBeNull() {
    this.check(this.value === null, "to be null");
  }
  toContain(x: unknown) {
    const v = this.value as { includes?: (y: unknown) => boolean };
    this.check(typeof v?.includes === "function" && v.includes(x), `to contain ${show(x)}`);
  }
}

declare global {
  interface Window {
    /** Set by the CLI: saves a screenshot of the stage and returns its path; `hideHud` leaves the HUD overlays out. */
    __draumShot?: (label: string, hideHud?: boolean) => Promise<string>;
  }
}

export class TestContext {
  /** The scripted input of the current start. */
  private input!: ScriptedInput;
  /** Where t.pointer and t.click left the pointer, in view pixels (the centre at a start). */
  private pointerAt: [number, number] = [0, 0];
  readonly shots: string[] = [];
  private engine: Engine;
  /** Game time and ticks of the starts before the current one. */
  private before = { time: 0, tick: 0 };
  /** How many times the game was started in this test. */
  starts = 0;
  /** What the game threw in the starts before the current one, with the start (1 for the first). */
  private earlierErrors: (ErrorRecord & { start: number })[] = [];
  /** @internal t.* calls that run the game or wait on the engine, in flight: the stall check in runOne waits meanwhile. */
  busy = 0;
  /** @internal the stall check's delivery of the loads the test waits for: stepping waits for it to end. */
  delivering: Promise<unknown> = Promise.resolve();
  /** @internal where a replay of this test stops (null: it runs to its end). */
  stopAt: StopAt | null = null;
  /** @internal the replay reached its stop point: the game holds, and every t.* call throws ReplayStop. */
  stopped = false;
  /** @internal called once when the replay stops. */
  onStop: () => void = () => {};

  constructor(
    engine: Engine,
    /** What the test and the game logged (the runner fills it from the console too). */
    readonly logs: LogLine[] = [],
  ) {
    this.engine = engine;
  }

  /** Throws ReplayStop once the replay has stopped. */
  private halt() {
    if (this.stopped) throw new ReplayStop();
  }

  /** Whether the replay is at its stop point (the current start is the one it stops in, at its tick): it stops there. */
  private reached(): boolean {
    const s = this.stopAt;
    if (this.stopped || !s || this.starts !== s.start || this.tree.tick < s.tick) return this.stopped;
    this.stopped = true;
    this.onStop();
    return true;
  }

  /** Runs a t.* call that moves the game or waits on the engine (its synchronous part at once), counted in `busy`. */
  private async moving<T>(fn: () => Promise<T>): Promise<T> {
    this.halt();
    this.busy++;
    try {
      return await fn();
    } finally {
      this.busy--;
    }
  }

  /** Steps the game once the stall check's delivery at this boundary has ended; a replay stops at its stop point. */
  private async step(ticks: number): Promise<void> {
    await this.delivering;
    if (!this.stopAt) return this.engine.step(ticks);
    for (let i = 0; i < ticks; i++) {
      if (this.reached()) throw new ReplayStop();
      await this.engine.step(1);
    }
    if (this.reached()) throw new ReplayStop();
  }

  /** Starts the game over: a scene (the main one by default) and a seed (the game's by default). */
  start(scene?: string, opts: { seed?: number } = {}): Promise<void> {
    return this.moving(() => this.startNow(scene, opts));
  }

  private async startNow(scene: string | undefined, opts: { seed?: number }): Promise<void> {
    if (this.starts > 0) {
      this.before.time += this.tree.time;
      this.before.tick += this.tree.tick;
      for (const e of this.tree.trace.errors.values()) this.earlierErrors.push({ ...e, start: this.starts });
    }
    this.starts++;
    this.input = new ScriptedInput();
    const [vw, vh] = this.engine.header.view;
    this.pointerAt = [vw / 2, vh / 2];
    // every load is delivered before the next tick, as in a headless run
    this.engine.loadPolicy = { kind: "all" };
    await this.engine.start({ scene, seed: opts.seed, source: this.input });
    if (this.starts > 1) this.pushLog({ t: 0, text: `t.start(): ${this.tree.currentPath ?? scene ?? this.engine.header.main}, seed ${this.tree.random.seed} (times below count from this start)` });
    // what ready() printed, warned and threw; from here on they go to the console as in live play, where the runner
    // keeps them with the test
    const trace = this.tree.trace;
    for (const e of trace.events) {
      // the console's own lines are in the log already: the runner takes them as they are logged
      if (e.kind === "print" && !e.fromConsole) this.pushLog({ t: e.t, text: e.text ?? "" });
      else if (e.kind === "warn") this.pushLog({ t: e.t, text: e.text ?? "", level: "warn" });
      else if (e.kind === "error") this.pushLog({ t: e.t, text: `${e.node ? e.node + ": " : ""}${e.text ?? ""}`, level: "error" });
    }
    trace.echo = true;
    // maps that script fields name start loading as the scene is made: they are there before the first tick too
    await texturesLoaded();
    if (this.reached()) throw new ReplayStop();
  }

  get tree(): SceneTree {
    return this.engine.tree!;
  }
  /** Game time since the current start. */
  get time() {
    return this.tree.time;
  }
  get tick() {
    return this.tree.tick;
  }
  /** Game time over every start of this test. */
  get totalTime() {
    return this.before.time + this.tree.time;
  }
  get totalTicks() {
    return this.before.tick + this.tree.tick;
  }
  /** What the game threw over every start of this test, with the start (1 for the first). */
  get gameErrors(): (ErrorRecord & { start: number })[] {
    return [...this.earlierErrors, ...[...this.tree.trace.errors.values()].map((e) => ({ ...e, start: this.starts }))];
  }

  /** Logs values with the game time; the report shows them under the test. */
  log(...args: unknown[]) {
    this.halt();
    this.pushLog({ t: this.time, text: logText(args) });
  }
  /** @internal */
  pushLog(line: LogLine) {
    if (this.logs.length < MAX_LOG) this.logs.push(line);
  }

  /**
   * The input of the current start as a recording: `draum see --replay` shows any moment of it. It starts in the
   * scene the start began with, also when the game has changed scene since. Its hashes end with the state now (the
   * test's end, where a replay of the trace to its end compares).
   */
  recording(): Recording {
    const t = this.tree;
    const h = this.engine.header;
    const input = [...t.input.recording];
    return { format: 1, game: h.name, scene: this.engine.startScene, seed: t.random.seed, tickRate: h.tickRate, ticks: t.tick, input, harness: 1, io: true, hashes: timeline(t) };
  }

  /** A node by name; fails the test when there is none. */
  find<T extends Node3D = any>(name: string): T {
    this.halt();
    const n = this.tree.find<T>(name);
    if (!n) throw new TestFailure(`no node named "${name}" at ${this.time.toFixed(2)} s`);
    return n;
  }

  /** Holds an action from now on (strength 0 to 1). */
  hold(action: string, strength = 1) {
    this.halt();
    this.known(action);
    this.input.set(this.tick, action, strength);
  }
  release(action: string) {
    this.halt();
    this.input.set(this.tick, action, 0);
  }
  /** Presses an action for a moment (0.1 s by default) starting now. */
  press(action: string, seconds = 0.1) {
    this.halt();
    this.known(action);
    this.input.set(this.tick, action, 1);
    this.input.set(this.tick + Math.max(1, Math.round(seconds / this.tree.dt)), action, 0);
  }
  /** Sets actions every tick from the game state (a bot): return { action: true / strength }. null stops it. */
  drive(fn: ((tree: SceneTree) => Record<string, number | boolean> | void) | null) {
    this.halt();
    this.input.drive = fn ? () => fn(this.tree) : null;
  }
  private known(action: string) {
    if (!(action in this.engine.inputMap)) throw new TestFailure(`no action "${action}" in game.js input (actions: ${Object.keys(this.engine.inputMap).join(", ")})`);
  }

  /**
   * Presses a key (a KeyboardEvent.code like 'KeyR' or 'Space') from the next tick for this long, one tick by default:
   * the game's keydown and keyup listeners get it, and the actions bound to the key are held meanwhile.
   */
  key(code: string, seconds = this.tree.dt) {
    this.halt();
    if (!isKeyCode(code)) throw new TestFailure(`t.key("${code}"): "${code}" is not a KeyboardEvent code (${KEY_CODE_EXAMPLES})`);
    this.input.set(this.tick, `key:${code}`, 1);
    this.input.set(this.tick + Math.max(1, Math.round(seconds / this.tree.dt)), `key:${code}`, 0);
  }

  /**
   * Clicks with the left button at the next tick: at the centre of the element a CSS selector matches (a HUD button),
   * or at a point of the view in pixels (t.click(640, 360)). The game's pointer, mouse and click listeners get it.
   */
  click(selector: string): void;
  click(x: number, y: number): void;
  click(target: string | number, y = 0) {
    this.halt();
    let at: InputEvent[];
    if (typeof target === "string") {
      const found = clickEntries(this.tick, target);
      if (found === "none") throw new TestFailure(`t.click("${target}"): no element matches in the page (elements with ids: ${stageIds()})`);
      if (found === "hidden") throw new TestFailure(`t.click("${target}"): "${target}" matches an element that is not shown (0×0)`);
      const [vw, vh] = this.engine.header.view;
      this.pointerAt = [found[0][2] * vw, found[1][2] * vh];
      at = found.slice(0, 2);
    } else at = this.moveTo(target, y, false);
    this.input.add([...at, [this.tick, "pointer:down", 0], [this.tick, "pointer:up", 0], [this.tick, "pointer:click", 0]]);
  }

  /**
   * Moves the pointer to a point of the view, in pixels, at the next tick; `down` presses the button there (true) or
   * releases it (false). The move's movementX and movementY are the distance from where the pointer was, so under
   * pointer lock it turns a mouse-look camera.
   */
  pointer(x: number, y: number, opts: { down?: boolean; button?: number } = {}) {
    this.halt();
    const moves = this.moveTo(x, y, true);
    if (opts.down !== undefined) moves.push([this.tick, opts.down ? "pointer:down" : "pointer:up", opts.button ?? 0]);
    this.input.add(moves);
  }

  /** Turns the mouse wheel at the next tick: deltaY in pixels (positive scrolls down). */
  wheel(dy: number) {
    this.halt();
    this.input.set(this.tick, "wheel:y", dy);
  }

  /** The entries that put the pointer at a point of the view (with a pointermove, and its movement, when `move`). */
  private moveTo(x: number, y: number, move: boolean): InputEvent[] {
    const [vw, vh] = this.engine.header.view;
    const [dx, dy] = [x - this.pointerAt[0], y - this.pointerAt[1]];
    this.pointerAt = [x, y];
    const t = this.tick;
    const out: InputEvent[] = [
      [t, "pointer:x", Math.round((x / vw) * 1e4) / 1e4],
      [t, "pointer:y", Math.round((y / vh) * 1e4) / 1e4],
    ];
    if (!move) return out;
    if (dx) out.push([t, "pointer:dx", dx]);
    if (dy) out.push([t, "pointer:dy", dy]);
    out.push([t, "pointer:move", 1]);
    return out;
  }

  /** Runs the game for this many seconds. */
  wait(seconds: number): Promise<void> {
    return this.moving(() => this.step(Math.max(0, Math.round(seconds / this.tree.dt))));
  }
  ticks(n: number): Promise<void> {
    return this.moving(() => this.step(n));
  }

  /**
   * Runs the game until fn(tree) is true; fails if it is not within `within` seconds (default 10), with the notable
   * nodes as they were when it gave up. Returns the time.
   */
  until(fn: (tree: SceneTree) => unknown, opts: { within?: number } = {}): Promise<number> {
    return this.moving(() => this.untilNow(fn, opts.within ?? 10));
  }

  private async untilNow(fn: (tree: SceneTree) => unknown, within: number): Promise<number> {
    const tree = this.tree;
    const end = tree.time + within;
    for (;;) {
      if (fn(tree)) return tree.time;
      if (tree.ended) {
        throw new TestFailure(`the game ended (quit ${show(tree.ended.result)}) at ${tree.time.toFixed(2)} s before this came true: ${src(fn)}`, notableNodes(tree));
      }
      if (tree.time >= end - 1e-9) throw new TestFailure(`not true within ${within} s (at ${tree.time.toFixed(2)} s): ${src(fn)}`, notableNodes(tree));
      await this.step(1);
    }
  }

  expect(value: unknown) {
    this.halt();
    return new Expect(value);
  }

  /** Saves a screenshot of now (under the CLI), and returns its path. With `{ hideHud }`, the HUD overlays are left out — a clean 3D frame. */
  shot(label = `t${this.time.toFixed(2)}`, opts: { hideHud?: boolean } = {}): Promise<string | null> {
    return this.moving(() => this.shotNow(label, opts.hideHud ?? false));
  }

  private async shotNow(label: string, hideHud: boolean): Promise<string | null> {
    await texturesLoaded();
    this.engine.render();
    if (!window.__draumShot) return null;
    const p = await window.__draumShot(label, hideHud);
    this.shots.push(p);
    return p;
  }

  print(...args: unknown[]) {
    this.halt();
    this.tree.print(...args);
  }
}

function src(fn: Function) {
  const s = fn.toString().replace(/\s+/g, " ");
  return s.length > 160 ? s.slice(0, 160) + "…" : s;
}

export interface TestResult {
  name: string;
  ok: boolean;
  skipped?: boolean;
  error?: string;
  at?: string;
  /** Game time and ticks over every start of the test. */
  time: number;
  tick: number;
  ms: number;
  shots: string[];
  /** What the test and the game logged, in order. */
  logs: LogLine[];
  /** The notable nodes when an `until` gave up. */
  state?: NotableNodes & { time: number };
  /** How many times the game was started (t.start() adds one). */
  starts: number;
  /** The input of the last start, replayable; null for a skipped test. */
  recording: Recording | null;
  /** A replay of the test reached its stop point (runOne with a StopAt): the game holds there. */
  stopped?: boolean;
}

/** @internal the page runs these */
export function takeTests(): Registered[] {
  const out = registered.splice(0);
  const only = out.filter((t) => t.only);
  return only.length ? only : out;
}

/** How long a test may wait, outside t.* calls, for something only game time brings before it fails. */
const STALL_MS = 2000;
const POLL_MS = 100;
const STALL =
  "the test is waiting for game time, which moves only in t.wait, t.ticks and t.until. A setTimeout or requestAnimationFrame in a test is on game time too: wait with await t.wait(seconds), or with await t.until(fn) for a condition";

/**
 * Runs a test function. Outside t.* calls the game does not tick, so a load the test waits for is delivered at the
 * boundary the game stopped at (as the next tick would deliver it), and a test that waits STALL_MS for anything else
 * fails: no tick would ever come.
 */
async function runFn(fn: TestFn, t: TestContext, engine: Engine): Promise<void> {
  let done = false;
  const run = (async () => fn(t))().finally(() => (done = true));
  // a replay that reached its stop point ends here, whatever the test does with the ReplayStop it gets
  const stopped = new Promise<void>((resolve) => (t.onStop = resolve));
  const stalled = new Promise<never>((_, reject) => {
    let idle = 0;
    const check = () => {
      if (done || t.stopped) return;
      if (t.busy > 0) idle = 0;
      else if (io.pending() > 0) {
        idle = 0;
        t.busy++;
        t.delivering = io.settle(t.tree, engine.loadPolicy).finally(() => t.busy--);
      } else if ((idle += POLL_MS) >= STALL_MS) return reject(new TestFailure(STALL));
      natives.setTimeout(check, POLL_MS);
    };
    natives.setTimeout(check, POLL_MS);
  });
  await Promise.race([run, stalled, stopped]);
}

const LEVELS = ["log", "info", "debug", "warn", "error"] as const;

/** Sends console output to fn while a test runs (and still to the console); returns the function that puts it back. */
function captureConsole(fn: (level: (typeof LEVELS)[number], args: unknown[]) => void): () => void {
  const saved = LEVELS.map((l) => console[l]);
  for (const [i, level] of LEVELS.entries()) {
    console[level] = (...args: unknown[]) => {
      fn(level, args);
      saved[i].apply(console, args);
    };
  }
  return () => LEVELS.forEach((l, i) => (console[l] = saved[i]));
}

/**
 * A game error is in the log once, the first time it happened. Each one that happened again gets a line after that
 * one with how many times, as a run's report counts them. The first line stays as the page's console printed it.
 */
function countErrors(logs: LogLine[], errors: ErrorRecord[]) {
  const used = new Set<LogLine>();
  for (const e of errors) {
    const i = logs.findIndex((l) => l.level === "error" && !used.has(l) && l.t === e.t && l.text.includes(e.message) && (!e.at || l.text.includes(e.at)));
    if (i < 0) continue;
    used.add(logs[i]);
    if (e.count > 1) logs.splice(i + 1, 0, { t: e.t, text: `the error above happened ${e.count} times` });
  }
}

/**
 * @internal Runs a test; with `stopAt` (a replay of its trace) it stops there and the game holds, the result marked
 * `stopped`.
 */
export async function runOne(t: Registered, stopAt: StopAt | null = null): Promise<TestResult> {
  const engine = getEngine();
  if (!engine) throw new Error("no game is loaded");
  const started = natives.now();
  if (t.skip) return { name: t.name, ok: true, skipped: true, time: 0, tick: 0, ms: 0, shots: [], logs: [], starts: 0, recording: null };
  const logs: LogLine[] = [];
  const restore = captureConsole((level, args) => {
    if (logs.length < MAX_LOG) logs.push({ t: engine.tree?.time ?? 0, text: logText(args), ...(level === "log" ? {} : { level }) });
  });
  try {
    const ctx = new TestContext(engine, logs);
    ctx.stopAt = stopAt;
    const done = () => {
      countErrors(logs, ctx.gameErrors);
      return { time: ctx.totalTime, tick: ctx.totalTicks, ms: natives.now() - started, shots: ctx.shots, logs, starts: ctx.starts, recording: ctx.recording() };
    };
    try {
      for (const [k, v] of Object.entries(t.storage ?? {})) localStorage.setItem(k, v);
      await ctx.start();
      await runFn(t.fn, ctx, engine);
      if (ctx.stopped) return { name: t.name, ok: true, stopped: true, ...done() };
      const errors = ctx.gameErrors;
      if (errors.length) {
        const e = errors[0];
        const start = ctx.starts > 1 ? ` in start ${e.start} of ${ctx.starts}, at ${e.t.toFixed(2)} s` : "";
        return { name: t.name, ok: false, error: `the game threw: ${e.message}${e.node ? ` (${e.node}, in ${e.during})` : ""}${start}`, at: e.at, ...done() };
      }
      return { name: t.name, ok: true, ...done() };
    } catch (e) {
      if (e instanceof ReplayStop) return { name: t.name, ok: true, stopped: true, ...done() };
      const err = e as Error;
      // the first game file in its stack, as file:line; none for an error whose message starts with its site
      const at = locate(e).at?.replace(/:\d+$/, "");
      return {
        name: t.name,
        ok: false,
        error: err instanceof TestFailure ? err.message : `${err?.name ?? "Error"}: ${err?.message ?? String(e)}`,
        at,
        ...(err instanceof TestFailure && err.state ? { state: { ...err.state, time: ctx.time } } : {}),
        ...done(),
      };
    }
  } finally {
    restore();
  }
}
