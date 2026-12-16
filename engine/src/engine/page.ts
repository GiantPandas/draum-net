import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { isDeviceName } from "./device-names.js";
import { makeEditor, pickNode } from "./editor.js";
import { ScreenEffect } from "./effects.js";
import { Engine, setEngine, type Problem } from "./engine.js";
import { asEngine } from "./harness/context.js";
import { devices } from "./harness/devices.js";
import { io, type Delivery, type Policy } from "./harness/io.js";
import { natives } from "./harness/natives.js";
import { stateHash, stateSnapshot, timeline, type Timeline } from "./hash.js";
import type { InputEvent } from "./input.js";
import { evalPath, inspect, notableNodes, setField, snapshot } from "./inspect.js";
import { texturesLoaded } from "./literals.js";
import { MultiMesh3D } from "./multimesh.js";
import { Node3D } from "./node.js";
import { MeshInstance3D } from "./nodes.js";
import { withNativeRandom } from "./random.js";
import { cameraInfo, describeNode, findByRef, FrameMeter, instanceScenes, nodeTree, rawLightCount, withRawRows } from "./report.js";
import { checkShaders, previewShader, type PreviewOptions } from "./shader-check.js";
import type { GameSource } from "./source.js";
export { serverSource, type GameSource } from "./source.js";
export { natives } from "./harness/natives.js";
import { runOne, takeTests, type StopAt, type TestResult } from "./test.js";
import { locate } from "./trace.js";

/**
 * The game page: the same page runs the game for the CLI (headless, stepped from outside), in the dev page (an iframe
 * the dev page drives) and in a static build. It exposes `window.draum`.
 */

export interface Recording {
  format: 1;
  game: string;
  scene: string;
  seed: number;
  tickRate: number;
  ticks: number;
  input: InputEvent[];
  /** Made by an engine with the harness: `input` may hold load deliveries. */
  harness?: 1;
  /** Load deliveries are recorded: in `input` as [tick, "io", count], and a tick with none delivered none. */
  io?: true;
  /** The state hash every 60 ticks and at the end, [tick, hash] (hash.ts): a replay checks it went the same way. */
  hashes?: Timeline;
}

export interface CameraSpec {
  position: [number, number, number];
  target: [number, number, number];
  fov?: number;
}

export type PageMode = "headless" | "dev" | "play";

declare global {
  interface Window {
    draum?: ReturnType<typeof makeApi>;
    draumReady?: Promise<{ ok: boolean; error?: { message: string; at?: string; problems?: Problem[] }; problems?: Problem[] }>;
  }
}

/**
 * How a run's loads are delivered: as its input recorded them up to the recording's last tick (`ticks`; without it,
 * all along), when it recorded them (`io`) or holds deliveries; else each before the next tick. [tick, "io", n]
 * delivers the n oldest, [tick, "io:<seq>", 1] the load with that issue number, [0, "io:start", n] the n oldest of the
 * start; in the order of the input, with the device entries recorded between them.
 */
function policyOf(input: InputEvent[] | undefined, ticks: number | undefined, io: boolean | undefined): Policy {
  const byTick = new Map<number, Delivery[]>();
  /** The device entries of each tick so far. */
  const seen = new Map<number, number>();
  for (const [tick, name, n] of input ?? []) {
    if (isDeviceName(name)) seen.set(tick, (seen.get(tick) ?? 0) + 1);
    if (name !== "io" && !name.startsWith("io:")) continue;
    const start = name === "io:start";
    const seq = name === "io" || start ? null : Number(name.slice(3));
    byTick.set(tick, [...(byTick.get(tick) ?? []), { after: seen.get(tick) ?? 0, seq, count: seq === null ? n : 1, start }]);
  }
  return io || byTick.size ? { kind: "recorded", byTick, until: ticks } : { kind: "all" };
}

/** Makes the synchronous part of every method run in engine scope (the code after an await runs where it lands). */
function engineScoped<T extends object>(obj: T): T {
  for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(obj))) {
    const fn = d.value;
    if (typeof fn !== "function") continue;
    Object.defineProperty(obj, k, {
      ...d,
      value: function (this: unknown, ...args: unknown[]) {
        return asEngine(() => fn.apply(this, args));
      },
    });
  }
  return obj;
}

function makeApi(engine: Engine, mode: PageMode) {
  let free: { cam: THREE.PerspectiveCamera; controls: OrbitControls } | null = null;
  let debug = false;
  let lastWall = 0;
  /** Frames drawn with timing since the start (`run --frames`), and the renderer's frame count at the start. */
  let meter = new FrameMeter(engine);
  let framesAtStart = 0;
  /** The playtest file loadTests imported, and its tests. */
  let loaded: { path: string; tests: ReturnType<typeof takeTests> } = { path: "", tests: [] };
  const tree = () => {
    if (!engine.tree) throw new Error("the game has not started");
    return engine.tree;
  };

  const api = {
    mode,
    engine,
    /** Edit mode, in the dev page only. */
    editor:
      mode === "dev"
        ? engineScoped(
            makeEditor(engine, {
              suspendFree(on) {
                if (free) free.controls.enabled = !on;
              },
            }),
          )
        : undefined,
    /** The game as loaded: header, scenes, input map, sounds, assets and load problems. */
    info() {
      return {
        header: engine.header,
        scenes: [...engine.scenes.keys()],
        problems: engine.problems,
        /** Scene files whose import threw, with the error and where, when the stack says. */
        sceneErrors: Object.fromEntries(engine.sceneErrors),
        input: engine.inputMap,
        sounds: Object.keys(engine.sounds),
        autoload: Object.keys(engine.autoload),
        assets: engine.assets.statuses().map((a) => ({ ...a, problems: a.problems.filter((p) => p.level !== "note") })),
        shaders: engine.shaders.statuses(),
        webgl: !!engine.renderer,
      };
    },

    /**
     * A recording given as `input`: `ticks` is how many ticks it covers (a run on past them gets every load before the
     * next tick), and `io` that it recorded its load deliveries (Recording.io), so a load it did not deliver stays out.
     */
    async start(opts: { scene?: string; seed?: number; input?: InputEvent[]; ticks?: number; io?: boolean } = {}) {
      engine.loadPolicy = engine.running ? { kind: "live" } : policyOf(opts.input, opts.ticks, opts.io);
      const t = await engine.start(opts);
      return asEngine(() => {
        meter = new FrameMeter(engine);
        framesAtStart = engine.renderer?.info.render.frame ?? 0;
        return { tick: t.tick, scene: t.currentPath };
      });
    },

    /**
     * Runs the game for this many seconds (stops early when it quits), sampling trace expressions on the way. `frames`
     * draws a timed frame after every tick, as live play would at one tick per frame.
     */
    async advance(seconds: number, opts: { trace?: string[]; every?: number; frames?: boolean } = {}) {
      const t = tree();
      const ticks = Math.round(seconds / t.dt);
      const every = opts.trace?.length ? Math.max(1, Math.round((opts.every ?? 0.5) / t.dt)) : 0;
      const sample = () => t.trace.samples.push({ t: Math.round(t.time * 1000) / 1000, values: Object.fromEntries(opts.trace!.map((e) => [e, evalPath(t, e)])) });
      const started = natives.now();
      if (every && t.tick === 0) sample();
      for (let i = 0; i < ticks && !t.ended && engine.tree === t; i++) {
        await engine.tick();
        asEngine(() => {
          if (every && t.tick % every === 0) sample();
          if (opts.frames) meter.frame();
        });
      }
      // loads the last tick began arrive now: the state after advance is the one the next tick starts from
      await io.settle(t, engine.loadPolicy);
      lastWall += natives.now() - started;
      return { tick: t.tick, time: t.time, ended: t.ended };
    },

    /**
     * Runs n ticks as advance does, with the state hash after each step; from tick `snapFrom` on, the state as a map too
     * (check's repeatable). `end` is the state as a map after the boundary, where advance leaves it.
     */
    async stepHashes(n: number, snapFrom = Infinity) {
      const t = tree();
      const steps: { tick: number; hash: string; snap?: Record<string, string> }[] = [];
      for (let i = 0; i < n && !t.ended && engine.tree === t; i++) {
        await engine.tick();
        steps.push({ tick: t.tick, hash: stateHash(t), ...(t.tick >= snapFrom ? { snap: stateSnapshot(t) } : {}) });
      }
      await io.settle(t, engine.loadPolicy);
      return { steps, tick: t.tick, end: stateSnapshot(t) };
    },

    /** Runs until a time (seconds since the start). */
    advanceTo(time: number, opts: { trace?: string[]; every?: number } = {}) {
      const t = tree();
      return api.advance(Math.max(0, time - t.time), opts);
    },

    /** Draws the current frame at a scale of the view size, once the textures asked for so far have loaded. */
    async render(scale = 1) {
      await texturesLoaded();
      return asEngine(() => {
        engine.resize(scale);
        engine.render();
        return engine.renderInfo();
      });
    },

    /** Values of trace expressions now. */
    sample(exprs: string[]) {
      const t = tree();
      return Object.fromEntries(exprs.map((e) => [e, evalPath(t, e)]));
    },

    /** Everything a run summary prints. */
    summary() {
      const t = tree();
      const game = engine.gameCamera(t);
      // first: a run with no camera warns here, as its frames would (not under a `see --camera` camera)
      engine.warnNoCamera(t, game);
      const camera = cameraInfo(t, game, engine.defaultCamera);
      const tr = t.trace;
      const p = tr.perf;
      let instances = 0;
      let bodies = 0;
      t.root.traverse((o) => {
        if (o instanceof MultiMesh3D) instances += o.count;
      });
      bodies = t.physics.bodyCount;
      const groups: Record<string, number> = {};
      t.root.traverse((o) => {
        if (o instanceof Node3D) for (const g of o.groups) groups[g] = (groups[g] ?? 0) + 1;
      });
      const sounds: Record<string, number> = {};
      for (const e of tr.events) if (e.kind === "sound" && e.name) sounds[e.name] = (sounds[e.name] ?? 0) + 1;
      return {
        scene: t.currentPath,
        seed: t.random.seed,
        ticks: t.tick,
        time: t.time,
        ended: t.ended,
        wallMs: Math.round(lastWall),
        signals: [...tr.signalCounts.entries()].map(([k, v]) => ({ signal: k, ...v })).sort((a, b) => a.first - b.first),
        prints: tr.events.filter((e) => e.kind === "print").map((e) => ({ t: e.t, text: e.text })),
        scenes: tr.events.filter((e) => e.kind === "scene").map((e) => ({ t: e.t, text: e.text })),
        warnings: tr.events.filter((e) => e.kind === "warn").map((e) => ({ t: e.t, text: e.text, rule: e.rule, at: e.at })),
        errors: [...tr.errors.values()],
        dropped: tr.dropped,
        sounds,
        ...notableNodes(t),
        camera,
        lights: api.lightsInfo(),
        cleanup: { ...t.cleanup },
        groups,
        samples: tr.samples,
        perf: {
          ticks: p.ticks,
          avgTickMs: p.ticks ? p.total / p.ticks : 0,
          avgScriptMs: p.ticks ? p.script / p.ticks : 0,
          avgPhysicsMs: p.ticks ? p.physics / p.ticks : 0,
          maxTickMs: p.maxTick,
          maxTickAt: p.maxTickAt * t.dt,
          firstTickMs: p.firstTick,
          nodes: t.nodeCount,
          bodies,
          instances,
        },
        /** The last frame drawn, or null when none was drawn since the start (a plain headless run draws none). */
        render: (engine.renderer?.info.render.frame ?? 0) > framesAtStart ? engine.renderInfo() : null,
        frames: meter.summary(),
        ui: engine.ui.texts(),
        held: t.input.held(),
      };
    },

    /** The input of this run so far, as a recording that replays it. */
    recording(): Recording {
      const t = tree();
      const input = [...t.input.recording];
      // every tick boundary records its deliveries, so a load still on its way at the end stays out of a replay
      return { format: 1, game: engine.header.name, scene: engine.startScene, seed: t.random.seed, tickRate: engine.header.tickRate, ticks: t.tick, input, harness: 1, io: true, hashes: timeline(t) };
    },
    /** The state's hash now (hash.ts), the same state as a flat map, and the checkpoints so far with the hash now. */
    stateHash: () => stateHash(tree()),
    stateSnapshot: () => stateSnapshot(tree()),
    timeline: () => timeline(tree()),

    /** Renders from a camera of its own (`see --camera`), or the game's again with null. */
    setCamera(spec: CameraSpec | null) {
      if (!spec) {
        engine.overrideCamera = free?.cam ?? null;
        return;
      }
      // three gives every object a random uuid: made with the browser's numbers, so a camera does not change the game
      const cam = withNativeRandom(() => new THREE.PerspectiveCamera(spec.fov ?? 60, engine.header.view[0] / engine.header.view[1], 0.05, 2000));
      cam.position.set(...spec.position);
      cam.lookAt(new THREE.Vector3(...spec.target));
      cam.updateMatrixWorld();
      engine.overrideCamera = cam;
    },

    /**
     * The camera the game draws from (a `see --camera` or free camera aside), resolved as a frame would resolve it, also
     * when none was drawn: a Camera3D, tree.camera, the first THREE camera in tree.scene, or the default one.
     */
    cameraInfo() {
      const t = tree();
      return cameraInfo(t, engine.gameCamera(t), engine.defaultCamera);
    },
    /** Lights no node made, and whether the default lights draw (with no light node and no such light). */
    lightsInfo() {
      const t = tree();
      const raw = rawLightCount(t);
      return { raw, rig: t.lights === 0 && raw === 0 };
    },

    // ---- the CLI's tree, inspect, check and frame cost ------------------------------------------------------------------
    nodeTree: () => nodeTree(tree()),
    /** One node in full, by ref (a name, a path, Name#n), and how many nodes the ref matches; node is null for none. */
    describe(ref: string) {
      const t = tree();
      const { node, ...found } = findByRef(t, ref);
      return { ...found, node: node ? describeNode(t, node) : null };
    },
    instanceScenes: () => instanceScenes(engine),
    /** Draws the current state n times, timed, and returns the cost (the first draw is kept apart). */
    frameCost(n = 6) {
      const m = new FrameMeter(engine);
      for (let i = 0; i < n; i++) m.frame();
      return m.summary();
    },

    // ---- draum check and see on shader files --------------------------------------------------------------------------
    /** Builds, compiles and draws each shader file (paths from the game folder), with the scenes' uses of it. */
    checkShaders: (paths: string[]) => checkShaders(engine, paths),
    /** Draws a shader at given times on a mesh under neutral lights, or a screen shader over a test scene. */
    previewShader: (opts: PreviewOptions) => previewShader(engine, opts),

    // ---- playtests ------------------------------------------------------------------------------------------------------
    async loadTests(path: string) {
      takeTests();
      await engine.source.import(path);
      const tests = takeTests();
      loaded = { path, tests };
      return tests.map((t) => ({ name: t.name, skip: !!t.skip }));
    },
    /**
     * Runs a test loadTests listed: the index-th when it has this name (two tests of a file may share a name), else the
     * first one with the name. `stopAt` stops it there and holds the game (a replay of its trace).
     */
    async runTest(name: string, index: number, opts: { stopAt?: StopAt } = {}): Promise<TestResult> {
      const { path, tests } = loaded;
      const t = tests[index]?.name === name ? tests[index] : tests.find((x) => x.name === name);
      if (!t) throw new Error(`the test "${name}" is not in ${path} any more (tests: ${tests.map((x) => x.name).join(", ")})`);
      lastWall = 0;
      return runOne(t, opts.stopAt ?? null);
    },

    // ---- the dev page ------------------------------------------------------------------------------------------------
    /** The node tree, with the raw three.js objects under each node and in tree.scene (rows the tree shows greyed). */
    snapshot() {
      const t = tree();
      return withRawRows(t, snapshot(t));
    },
    inspect: (id: number) => inspect(tree(), id),
    setField: (id: number, key: string, value: unknown) => setField(tree(), id, key, value),
    /** Sets a shader node's params (MeshInstance3D, ScreenEffect) in this run: it draws with them at once. */
    setShaderParams(id: number, params: Record<string, unknown>) {
      const n = tree().root.getObjectById(id);
      if (!(n instanceof MeshInstance3D || n instanceof ScreenEffect) || !n.shader) return false;
      // an object of this page's: the dev page's own objects are of another window
      n.params = { ...params };
      return true;
    },
    status() {
      const t = engine.tree;
      return {
        tick: t?.tick ?? 0,
        time: t?.time ?? 0,
        ended: t?.ended ?? null,
        hold: engine.hold,
        speed: engine.speed,
        free: !!free,
        debug,
        errors: t ? [...t.trace.errors.values()].slice(-20) : [],
        events: t ? t.trace.events.slice(-120) : [],
        perf: t ? { avgTickMs: t.trace.perf.ticks ? t.trace.perf.total / t.trace.perf.ticks : 0, nodes: t.nodeCount, bodies: t.physics.bodyCount } : null,
        render: engine.renderInfo(),
        held: t?.input.held() ?? {},
      };
    },
    setHold(on: boolean) {
      engine.hold = on;
    },
    setSpeed(s: number) {
      engine.speed = s;
    },
    async stepTicks(n = 1) {
      await engine.step(n);
      return asEngine(() => {
        engine.render();
        return api.status();
      });
    },
    /** Starts over with the devices as input (and plays, in a page booted held). */
    async restart(seed?: number) {
      await engine.start({ seed });
      if (engine.mode === "live" && !engine.running) engine.run();
    },
    /**
     * Replays a recording to its last tick as fast as it goes, then hands over to the devices: the dev page's
     * "replay to here" after a code change.
     */
    async replay(rec: Recording, live = true) {
      engine.loadPolicy = policyOf(rec.input, rec.ticks, rec.io);
      const t = await engine.start({ scene: rec.scene, seed: rec.seed, input: rec.input });
      const started = natives.now();
      for (let i = 0; i < rec.ticks && !t.ended && engine.tree === t; i++) await engine.tick();
      await io.settle(t, engine.loadPolicy);
      if (live && engine.device) {
        devices.release(t);
        t.input.source = engine.device;
        engine.loadPolicy = { kind: "live" };
        if (!engine.running) engine.run();
      }
      return { ticks: t.tick, ms: Math.round(natives.now() - started) };
    },
    /**
     * Builds an asset again from its changed files and swaps it into every node that shows it. The game does not tick
     * meanwhile, and the asset's module and build use the browser's numbers, not the game's.
     */
    reloadAsset(src: string) {
      return engine.between(async () => {
        await engine.assets.reload(src);
        let n = 0;
        tree().root.traverse((o) => {
          if ((o as { _swap?: () => void })._swap && (o as { src?: string }).src === src) {
            (o as unknown as { _swap: () => void })._swap();
            n++;
          }
        });
        return n;
      });
    },
    /**
     * Imports a shader file again (it or its params.json changed) and rebuilds every node that uses it, in place. As
     * with reloadAsset, the game does not tick meanwhile and the module uses the browser's numbers.
     */
    reloadShader(path: string) {
      return engine.between(async () => {
        await engine.shaders.reload(path);
        let n = 0;
        tree().root.traverse((o) => {
          const user = o as { _usesShader?(p: string): boolean; _applyShaders?(): void };
          if (user._usesShader?.(path)) {
            user._applyShaders!();
            n++;
          }
        });
        return n;
      });
    },
    /** The node (and instance) under a point of the view, in 0–1 coordinates: a named node, or in edit mode any node a scene made. */
    pick(x: number, y: number) {
      tree();
      return pickNode(engine, x, y, !!api.editor?.enabled);
    },
    instance(id: number, i: number) {
      const n = tree().root.getObjectById(id);
      return n instanceof MultiMesh3D ? n.instance(i) : null;
    },
    setDebug(on: boolean) {
      debug = on;
      const t = tree();
      if (on) t._addInternal(t.physics.debugLines());
      else t.scene.getObjectByName("physics-debug")?.removeFromParent();
    },
    /** A free orbit camera over the game, starting where the last frame was drawn from; or the game's camera again. */
    setFree(on: boolean) {
      if (!on) {
        free?.controls.dispose();
        free = null;
        engine.overrideCamera = null;
        return;
      }
      tree();
      const base = engine.lastDrawCamera ?? engine.defaultCamera;
      const cam = withNativeRandom(() => new THREE.PerspectiveCamera(60, engine.header.view[0] / engine.header.view[1], 0.05, 4000));
      base.updateWorldMatrix(true, false);
      cam.position.setFromMatrixPosition(base.matrixWorld);
      const target = cam.position.clone().add(new THREE.Vector3(0, 0, -10).transformDirection(base.matrixWorld));
      const controls = new OrbitControls(cam, engine.stage);
      controls.target.copy(target);
      controls.update();
      free = { cam, controls };
      engine.overrideCamera = cam;
    },
    /** A PNG of the current frame (the HUD is not in it), for notes. */
    frameImage(): string {
      engine.render();
      return engine.renderer?.domElement.toDataURL("image/png") ?? "";
    },
  };
  engine.onFrame = () => {
    if (debug && engine.tree) engine.tree.physics.debugLines();
    api.editor?._drawOverlay();
  };
  return engineScoped(api);
}

/** Fits the stage into the window, keeping the view's aspect. */
function fit(engine: Engine) {
  const [w, h] = engine.header.view;
  const s = Math.min(window.innerWidth / w, window.innerHeight / h);
  engine.resize(s);
  engine.stage.style.left = `${Math.max(0, (window.innerWidth - w * s) / 2)}px`;
  engine.stage.style.top = `${Math.max(0, (window.innerHeight - h * s) / 2)}px`;
  engine.stage.style.position = "absolute";
}

function showError(stage: HTMLElement, message: string) {
  const el = document.createElement("pre");
  el.style.cssText = "position:fixed;inset:0;margin:0;padding:24px;background:#1b1c1f;color:#f3b0a6;font:13px/1.5 ui-monospace,monospace;white-space:pre-wrap;z-index:10";
  el.textContent = message;
  stage.ownerDocument.body.appendChild(el);
}

/** Boots the game in this page. */
export async function bootPage(opts: { source: GameSource; mode: PageMode; seed?: number; held?: boolean }) {
  const stage = document.getElementById("stage") ?? document.body.appendChild(Object.assign(document.createElement("div"), { id: "stage" }));
  let engine: Engine;
  try {
    engine = await Engine.boot({ source: opts.source, stage, mode: opts.mode === "headless" ? "headless" : "live" });
  } catch (e) {
    const { message, at } = locate(e);
    const problems = (e as { problems?: Problem[] }).problems;
    if (opts.mode !== "headless") showError(stage, `The game did not load.\n\n${at ? at + ": " : ""}${message}`);
    return { ok: false as const, error: { message, at, problems } };
  }
  setEngine(engine);
  window.draum = makeApi(engine, opts.mode);
  // the class list imports the game's script files: before the game starts, in engine scope, so their top-level code
  // uses neither the game's random numbers nor the boot stream
  await window.draum.editor?.classes();
  const errors = engine.problems.filter((p) => p.level === "error");
  if (opts.mode === "headless") return { ok: true as const, problems: engine.problems };
  if (errors.length && opts.mode === "play") {
    showError(stage, `The game did not load.\n\n${errors.map((p) => `${p.at ? p.at + ": " : ""}${p.message}`).join("\n")}`);
    return { ok: false as const, error: { message: errors[0].message, problems: engine.problems } };
  }
  fit(engine);
  natives.listen(window, "resize", () => fit(engine));
  // held: the dev page replays a recording first (api.replay starts and plays)
  if (!opts.held) {
    await engine.start({ seed: opts.seed });
    engine.run();
  }
  return { ok: true as const };
}
