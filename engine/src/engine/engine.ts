import * as THREE from "three";
import { AssetLibrary } from "./assets.js";
import { AudioOut, type SoundTable } from "./audio.js";
import { EffectStack, screenPasses } from "./effects.js";
import { asEngine, asEngineUntilDone, asGame, asRender, ctx, install } from "./harness/context.js";
import { devices } from "./harness/devices.js";
import { io, type Policy } from "./harness/io.js";
import { natives } from "./harness/natives.js";
import { checkInputMap, DeviceInput, InputState, ScriptedInput, type InputEvent, type InputMap, type InputSource } from "./input.js";
import { checkpoint } from "./hash.js";
import { resetLiterals, setTextureSource, texturesLoaded } from "./literals.js";
import { isScene, Node3D, type NodeClass, type Scene } from "./node.js";
import { _setGameCamera, Camera3D, gradient, studioEnvironment } from "./nodes.js";
import { isPart, markPart } from "./parts.js";
import { initPhysics } from "./physics.js";
import { ShaderLibrary } from "./shaders.js";
import type { GameSource } from "./source.js";
import { locate } from "./trace.js";
import { normalise, SceneTree } from "./tree.js";
import { Ui } from "./ui.js";

export const FORMAT = 1;

/** game.js's `game` literal. */
export interface GameHeader {
  format: 1;
  name: string;
  /** The first scene, from the game folder. */
  main: string;
  seed: number;
  /** The view size in CSS pixels; the HUD is laid out at this size. */
  view: [number, number];
  /** Ticks per second. */
  tickRate: number;
  /** Gravity along Y in m/s². */
  gravity: number;
}

export interface Problem {
  level: "error" | "warning";
  message: string;
  at?: string;
}

/** Reads and checks the header; fills defaults. */
export function readGameHeader(raw: unknown): { header: GameHeader | null; problems: Problem[] } {
  const problems: Problem[] = [];
  const err = (message: string) => problems.push({ level: "error", message });
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    err("game.js needs `export const game = { format: 1, name: 'My game', main: 'scenes/main.scene.js' }`");
    return { header: null, problems };
  }
  const g = raw as Record<string, unknown>;
  if (g.format !== FORMAT) err(`game.format must be ${FORMAT}`);
  if (typeof g.name !== "string" || !g.name.trim()) err("game.name must be a name");
  if (typeof g.main !== "string" || !/\.scene\.m?js$/.test(g.main)) err("game.main must be the first scene's file, like 'scenes/main.scene.js'");
  const view = g.view ?? [1280, 720];
  if (!Array.isArray(view) || view.length !== 2 || !view.every((n) => typeof n === "number" && n >= 64 && n <= 4096)) err("game.view must be [width, height] in pixels");
  const tickRate = g.tickRate ?? 60;
  if (typeof tickRate !== "number" || !Number.isInteger(tickRate) || tickRate < 10 || tickRate > 240) err("game.tickRate must be a whole number of ticks per second, 10 to 240");
  const seed = g.seed ?? 1;
  if (typeof seed !== "number" || !Number.isInteger(seed)) err("game.seed must be a whole number");
  const gravity = g.gravity ?? -9.81;
  if (typeof gravity !== "number") err("game.gravity must be a number (m/s² along Y, negative is down)");
  const known = new Set(["format", "name", "main", "seed", "view", "tickRate", "gravity", "description", "author", "version"]);
  for (const k of Object.keys(g)) if (!known.has(k)) problems.push({ level: "warning", message: `game.${k} is not a header field (${[...known].join(", ")})` });
  if (problems.some((p) => p.level === "error")) return { header: null, problems };
  return {
    header: { format: 1, name: g.name as string, main: normalise(g.main as string), seed: seed as number, view: view as [number, number], tickRate: tickRate as number, gravity: gravity as number },
    problems,
  };
}

export interface BootOptions {
  source: GameSource;
  /** The element the game draws in: the canvas and the HUD go inside. */
  stage: HTMLElement;
  /** headless: stepped by the CLI; live: real time, devices, sound. */
  mode: "headless" | "live";
}

export interface StartOptions {
  scene?: string;
  seed?: number;
  /** Scripted input events (headless runs, replays). Live play reads the devices when this is not given. */
  input?: InputEvent[];
  source?: InputSource;
}

/** One game in a page: its files, renderer, assets and the tree that runs. */
export class Engine {
  header!: GameHeader;
  inputMap: InputMap = {};
  sounds: SoundTable = {};
  autoload: Record<string, NodeClass | Scene> = {};
  readonly problems: Problem[] = [];
  readonly scenes = new Map<string, Scene>();
  /** Scene files that did not import: changeScene to one reports why. */
  readonly sceneErrors = new Map<string, { message: string; at?: string }>();
  readonly assets: AssetLibrary;
  readonly shaders: ShaderLibrary;
  renderer: THREE.WebGLRenderer | null = null;
  ui!: Ui;
  audio!: AudioOut;
  tree: SceneTree | null = null;
  /** The scene the current start began with: what a recording of it replays from, whatever scene runs now. */
  startScene = "";
  device: DeviceInput | null = null;
  /** Real-time loop state (live mode). */
  running = false;
  /** The loop does not tick while held (the dev page's pause); the game's own tree.paused is separate. */
  hold = false;
  speed = 1;
  /** When tracked loads reach the game: before the next tick (headless, playtests), as they finish (live), as recorded (replays). */
  loadPolicy: Policy = { kind: "all" };
  /** Starts and page calls that step the game: the live loop does not tick while one runs. */
  busy = 0;
  /** A live frame's ticks are running (they await their loads). */
  private pumping = false;
  /** The last live frame's ticks and draw. */
  private pumped: Promise<void> = Promise.resolve();
  /** A camera that replaces the game's for rendering (the dev page's free camera, `see --camera`). */
  overrideCamera: THREE.Camera | null = null;
  /** The camera the last frame was drawn from (an override included); null before the first frame. */
  lastDrawCamera: THREE.Camera | null = null;
  /** The last scene that ran a whole tick: before its first one, ready()'s loads may still be on their way. */
  private tickedScene: Node3D | null = null;
  /** Called after each rendered frame (the dev page). */
  onFrame: (() => void) | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private scale = 1;
  private defaultLights: THREE.Group | null = null;
  /** Draws through the ScreenEffects' passes, made when the first one is in the tree. */
  private effects: EffectStack | null = null;
  /** What draws when the game has no camera: at (0, 6, 12), looking at the origin. */
  readonly defaultCamera = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 2000);
  private acc = 0;
  private last = 0;
  private raf = 0;

  private constructor(
    readonly source: GameSource,
    readonly stage: HTMLElement,
    readonly mode: "headless" | "live",
  ) {
    this.assets = new AssetLibrary(source);
    this.shaders = new ShaderLibrary(source);
    this.defaultCamera.position.set(0, 6, 12);
    this.defaultCamera.lookAt(0, 0, 0);
  }

  /** Loads the game: Rapier, game.js, every scene, every asset and shader the scenes use; makes the renderer and the HUD. */
  static async boot(opts: BootOptions): Promise<Engine> {
    const e = new Engine(opts.source, opts.stage, opts.mode);
    install(e);
    try {
      await e.load(opts);
    } finally {
      ctx.booting = false;
    }
    for (const message of await texturesLoaded()) e.problems.push({ level: "error", message });

    const [w, h] = e.header.view;
    opts.stage.style.width = `${w}px`;
    opts.stage.style.height = `${h}px`;
    opts.stage.style.position = "relative";
    opts.stage.style.overflow = "hidden";
    opts.stage.style.transformOrigin = "0 0";
    const canvas = document.createElement("canvas");
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
    opts.stage.appendChild(canvas);
    e.canvas = canvas;
    try {
      const r = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: opts.mode === "headless", powerPreference: "high-performance" });
      r.shadowMap.enabled = true;
      r.shadowMap.type = THREE.PCFShadowMap;
      r.toneMapping = THREE.ACESFilmicToneMapping;
      r.outputColorSpace = THREE.SRGBColorSpace;
      e.renderer = r;
      e.shaders.attach(r);
      e.resize(1);
    } catch (err) {
      e.problems.push({ level: "error", message: `WebGL is not available: ${(err as Error).message}` });
    }
    const hud = document.createElement("div");
    hud.className = "draum-ui";
    hud.style.cssText = "position:absolute;inset:0;pointer-events:none;font:16px system-ui,sans-serif;color:#fff";
    opts.stage.appendChild(hud);
    const style = document.createElement("style");
    style.textContent = ".draum-ui [data-action], .draum-ui button, .draum-ui .interactive { pointer-events: auto; cursor: pointer }";
    document.head.appendChild(style);
    e.ui = new Ui(hud);
    e.uiHtml = await opts.source.text("ui.html");
    e.ui.load(e.uiHtml);
    e.audio = new AudioOut(e.sounds, opts.source, opts.mode === "live");
    await e.audio.prepare();
    if (opts.mode === "live") {
      e.device = new DeviceInput(e.inputMap, window, opts.stage);
      // a person's key or click: synthetic events (replays, scripted input) do not unlock audio
      const unlock = (ev: Event) => {
        if (ev.isTrusted) e.audio.unlock();
      };
      natives.listen(window, "keydown", unlock);
      natives.listen(window, "mousedown", unlock);
    }
    return e;
  }

  /**
   * The game's modules, every scene, and the assets and shaders the scenes use: what runs while the page boots
   * (module-scope Math.random draws the boot stream here).
   */
  private async load(opts: BootOptions) {
    await initPhysics();
    // before any game file loads: a material map that names no file is an error where the scene or script wrote it
    setTextureSource(opts.source);
    const game = await opts.source.import("game.js");
    const { header, problems } = readGameHeader(game.game);
    this.problems.push(...problems);
    if (!header) throw Object.assign(new Error(problems.filter((p) => p.level === "error").map((p) => p.message).join("; ")), { problems });
    this.header = header;
    for (const m of checkInputMap(game.input)) this.problems.push({ level: "error", message: m });
    this.inputMap = (game.input as InputMap) ?? {};
    for (const m of AudioOut.check(game.sounds)) this.problems.push({ level: "error", message: m });
    this.sounds = (game.sounds as SoundTable) ?? {};
    if (game.autoload !== undefined) {
      if (!game.autoload || typeof game.autoload !== "object") this.problems.push({ level: "error", message: "autoload must be an object of { name: NodeClass or scene }" });
      else this.autoload = game.autoload as Record<string, NodeClass | Scene>;
    }
    for (const path of opts.source.scenes) {
      try {
        const mod = await opts.source.import(path);
        if (!isScene(mod.default)) {
          this.problems.push({ level: "error", at: path, message: `${path} must \`export default node(…)\` (a scene)` });
          continue;
        }
        this.scenes.set(path, mod.default as Scene);
      } catch (err) {
        const found = locate(err);
        // a syntax error or a missing export names no file: the server finds it in the scene's files
        const { message, at } = found.at ? found : ((await opts.source.loadSite?.(path, found.message)) ?? found);
        this.sceneErrors.set(path, { message, at });
        this.problems.push({ level: "error", at: at ?? path, message: `${path} did not load: ${message}` });
      }
    }
    if (!this.scenes.has(header.main)) this.problems.push({ level: "error", message: `game.main: no scene ${header.main} (scenes: ${[...this.scenes.keys()].join(", ") || "none"})` });
    await this.assets.loadDeclared();
    await this.shaders.loadDeclared();
  }

  /** The stage's scale on screen (1 = the view size); the canvas renders sharp at that scale. */
  resize(scale: number) {
    this.scale = scale;
    const [w, h] = this.header.view;
    this.stage.style.transform = scale === 1 ? "" : `scale(${scale})`;
    if (!this.renderer) return;
    const dpr = this.mode === "live" ? window.devicePixelRatio || 1 : 1;
    this.renderer.setPixelRatio(dpr * scale);
    this.renderer.setSize(w, h, false);
  }

  /**
   * Starts the game over in a new tree: autoloads, then the scene (the main one by default). Resolves once every load
   * the autoloads and the scene began has been delivered, so they are in before the first tick.
   */
  async start(opts: StartOptions = {}): Promise<SceneTree> {
    this.busy++;
    try {
      const tree = asEngine(() => this.newTree(opts));
      await io.settleAll(tree);
      return tree;
    } finally {
      this.busy--;
    }
  }

  private newTree(opts: StartOptions): SceneTree {
    const old = this.tree;
    if (old) {
      devices.release(old);
      old.dispose();
      // a settle of the old tree that is still running (a live frame's tick, an earlier start) stops here
      io.drop(old);
    }
    // literal meshes and materials are shared within a run only: a script's change to one does not reach the next
    resetLiterals();
    this.shaders.reset();
    const source = opts.source ?? (opts.input || !this.device ? new ScriptedInput(opts.input ?? []) : this.device);
    const tree = new SceneTree(
      { assets: this.assets, shaders: this.shaders, ui: this.ui, audio: this.audio, scenes: this.scenes, sceneErrors: this.sceneErrors, renderer: this.renderer },
      { seed: opts.seed ?? this.header.seed, tickRate: this.header.tickRate, gravity: this.header.gravity, input: new InputState(this.inputMap, source) },
    );
    tree.trace.echo = this.mode === "live";
    this.tree = tree;
    this.startScene = normalise(opts.scene ?? this.header.main);
    ctx.started = true;
    tree.activate();
    this.ui.load(this.uiHtml);
    // node constructors and ready() are game code
    asGame(null, () => {
      for (const [name, what] of Object.entries(this.autoload)) {
        try {
          const n = isScene(what) ? what.instantiate({ name }) : new (what as NodeClass)();
          n.name = name;
          tree._addAutoload(n);
        } catch (e) {
          tree._error(e, null, `making the autoload "${name}"`);
        }
      }
      try {
        tree.changeScene(opts.scene ?? this.header.main);
      } catch (e) {
        tree._error(e, null, "changing to the first scene");
      }
    });
    this.acc = 0;
    return tree;
  }

  /** ui.html, to reset the HUD on every start. */
  private uiHtml: string | null = null;

  /**
   * Runs engine work that awaits (a hot reload) while the game does not tick: the live loop holds, the work waits for
   * the ticks of a frame that are running, and to its end the work runs as the engine, after its awaits too. Page calls
   * that start or step the game do not wait for it: the caller keeps them apart.
   */
  async between<T>(fn: () => Promise<T>): Promise<T> {
    this.busy++;
    try {
      await this.pumped;
      return await asEngineUntilDone(fn);
    } finally {
      this.busy--;
    }
  }

  /**
   * One tick: the camera's aspect, device events, the loads due at this boundary, then the tree's step, and a state
   * hash every 60 ticks (hash.ts). The only caller of tree.step().
   */
  async tick(): Promise<void> {
    const t = this.tree!;
    // the game reads its camera at the view's aspect, the one its frames draw at, whether frames are drawn or not
    this.fitAspect(this.gameCamera(t));
    await devices.beforeTick(t);
    await io.settle(t, this.loadPolicy);
    // a start while the loads settled made a new tree: this tick belonged to the old one
    if (this.tree !== t) return;
    const scene = t.current;
    // waits for the code after the awaits in the tick's timer and frame callbacks, which runs as their owners' code
    await t.step();
    if (t.current === scene) this.tickedScene = scene;
    checkpoint(t);
  }

  /** Runs ticks now (headless stepping, playtests, the dev page's step button); stops when the game quits. */
  async step(ticks = 1): Promise<void> {
    const tree = this.tree;
    for (let i = 0; i < ticks && tree && this.tree === tree && !tree.ended; i++) await this.tick();
  }

  /** Draws the current state: game time, and Math.random from a stream of the draw's own (the game's numbers are not used up). */
  render() {
    const tree = this.tree;
    if (!tree) return;
    asRender(tree, () => this.draw());
    if (this.onFrame) asEngine(this.onFrame);
  }

  /**
   * The camera the game draws from, an override aside: tree.camera, else the first THREE camera the game put in
   * tree.scene (a walk on each call that stops at the first camera, so a camera added at any time is seen; `walk`, a
   * findInScene() made already, saves it). Null when there is none: the default camera draws.
   */
  gameCamera(tree: SceneTree, walk?: { camera: THREE.Camera | null }): THREE.Camera | null {
    return tree.camera ?? (walk ?? this.findInScene(tree, false)).camera;
  }

  /**
   * The first THREE camera the game put in tree.scene (depth first, in children order) and, with `lights`, whether
   * it put a light there too (a raw light). The walk stops when it has found what it looks for. See walkGame for what
   * it leaves out: the objects the engine made for nodes, and a CubeCamera's cameras.
   */
  findInScene(tree: SceneTree, lights: boolean): { camera: THREE.Camera | null; rawLight: boolean } {
    let camera: THREE.Camera | null = null;
    let rawLight = false;
    walkGame(tree, (o) => {
      if (!camera && (o as THREE.Camera).isCamera) camera = o as THREE.Camera;
      if (lights && (o as THREE.Light).isLight) rawLight = true;
      return camera !== null && (rawLight || !lights);
    });
    return { camera, rawLight };
  }

  /** The camera a frame draws from now: an override (the free, edit or `see --camera` camera), else the game's, else the default one. */
  viewCamera(tree: SceneTree): THREE.Camera {
    return this.overrideCamera ?? this.gameCamera(tree) ?? this.defaultCamera;
  }

  /**
   * Warns once per start when the default camera draws: a scene was made, the game has no camera (`game` is null) and
   * no override draws instead. A scene that failed to build has errors of its own, and its camera may be fine.
   */
  warnNoCamera(tree: SceneTree, game: THREE.Camera | null) {
    if (!game && !this.overrideCamera && tree.current) tree._warn(NO_CAMERA, undefined, { rule: "no-camera" });
  }

  /** True when `cam` is a perspective camera whose aspect is not the view's. */
  private offAspect(cam: THREE.Camera | null): cam is THREE.PerspectiveCamera {
    const [w, h] = this.header.view;
    return !!(cam as THREE.PerspectiveCamera | null)?.isPerspectiveCamera && Math.abs((cam as THREE.PerspectiveCamera).aspect - w / h) > 1e-6;
  }

  /**
   * Gives the game's camera the view's aspect for good, at each tick boundary: a raw camera made with
   * window.innerWidth / innerHeight, or a Camera3D's lens in a view that is not 16:9. The game's rays and projections
   * then match its frames, and they are the same in run, run --frames, see, the studio and a build.
   */
  private fitAspect(cam: THREE.Camera | null) {
    if (!this.offAspect(cam)) return;
    const [w, h] = this.header.view;
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
  }

  /**
   * Runs fn with `cam` at the view's aspect (a frame, or a pick in it). A camera the game can read gets its aspect and
   * projection back after fn, so a frame never changes what the game reads: one made since the last tick boundary
   * takes the view's aspect at the next one, in every mode. Only the default camera keeps it.
   */
  atViewAspect<T>(cam: THREE.Camera, fn: () => T): T {
    if (!this.offAspect(cam)) return fn();
    const own = cam !== this.defaultCamera;
    const aspect = cam.aspect;
    if (own) {
      _projection.copy(cam.projectionMatrix);
      _projectionInverse.copy(cam.projectionMatrixInverse);
    }
    const [w, h] = this.header.view;
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    if (!own) return fn();
    try {
      return fn();
    } finally {
      cam.aspect = aspect;
      cam.projectionMatrix.copy(_projection);
      cam.projectionMatrixInverse.copy(_projectionInverse);
    }
  }

  private draw() {
    const tree = this.tree;
    const r = this.renderer;
    if (!tree || !r) return;
    const scene = tree.scene;
    // with no light node, one walk finds a raw camera and whether a raw light lights the scene; else the camera walk
    // stops at the first camera, and there is none when tree.camera is set
    const walk = tree.lights === 0 ? this.findInScene(tree, true) : undefined;
    const game = this.gameCamera(tree, walk);
    // found once here for every DirectionalLight3D, whose shadows follow it
    _setGameCamera(tree, game);
    tree.prepareRender();
    if (walk && !walk.rawLight) {
      if (!this.defaultLights) this.defaultLights = makeDefaultLights();
      if (this.defaultLights.parent !== scene) tree._addInternal(this.defaultLights);
    } else this.defaultLights?.removeFromParent();
    if (!scene.background) scene.background = defaultSky();
    r.toneMappingExposure = (scene.userData.exposure as number | undefined) ?? 1;
    scene.environment = scene.userData.environment === "studio" ? studioEnvironment(r) : null;
    scene.environmentIntensity = (scene.userData.environmentIntensity as number | undefined) ?? 1;
    // not before the scene's first tick, nor while a load is on its way: a camera made after ready()'s loads comes later
    if (tree.current === this.tickedScene && io.pending() === 0) this.warnNoCamera(tree, game);
    const cam = this.overrideCamera ?? game ?? this.defaultCamera;
    this.lastDrawCamera = cam;
    // the listener hears from the camera that draws, and node sounds play from where their nodes are
    asEngine(() => this.audio.follow(cam));
    if (this.defaultLights?.parent) followCamera(this.defaultLights, cam);
    const frame = () => {
      const passes = screenPasses(tree);
      if (passes.length) (this.effects ??= new EffectStack(r)).render(scene, cam, passes);
      else r.render(scene, cam);
    };
    this.atViewAspect(cam, () => {
      frame();
      // a shader whose GLSL did not compile in this frame draws as the placeholder from now on: draw the frame again
      if (this.shaders.takeFailures(tree)) frame();
    });
  }

  /**
   * Plays in real time: ticks at the tick rate whatever the frame rate, draws every frame. A frame's ticks await their
   * loads (policy live: only the finished ones are delivered), so one frame's ticks run at a time; a frame that comes
   * while they still run only draws.
   */
  run() {
    if (this.running) return;
    this.running = true;
    this.loadPolicy = { kind: "live" };
    this.last = natives.now();
    const frame = (now: number) => {
      if (!this.running) return;
      const tree = this.tree;
      const elapsed = Math.min((now - this.last) / 1000, 0.25);
      this.last = now;
      if (tree && !this.hold && !tree.ended && this.busy === 0) this.acc += elapsed * this.speed;
      if (this.pumping) this.render();
      else this.pumped = this.pump();
      this.raf = natives.raf(frame);
    };
    this.raf = natives.raf(frame);
  }

  /** The ticks a frame owes (at most 8), then a draw. */
  private async pump() {
    this.pumping = true;
    try {
      const tree = this.tree;
      let n = 0;
      while (tree && this.tree === tree && !tree.ended && !this.hold && this.busy === 0 && this.acc >= tree.dt && n < 8) {
        await this.tick();
        this.acc -= tree.dt;
        n++;
      }
      if (n === 8) this.acc = 0;
      this.render();
    } finally {
      this.pumping = false;
    }
  }

  stop() {
    this.running = false;
    natives.cancelRaf(this.raf);
  }

  /** What the renderer drew last frame. */
  renderInfo() {
    const info = this.renderer?.info.render;
    return { drawCalls: info?.calls ?? 0, triangles: info?.triangles ?? 0 };
  }
}

const NO_CAMERA =
  "no camera: drawing from the default camera at (0, 6, 12) looking at (0, 0, 0). Add a Camera3D node, or put a THREE camera in a node with this.add(camera)";

const _projection = new THREE.Matrix4();
const _projectionInverse = new THREE.Matrix4();

/**
 * Visits the objects the game put in tree.scene, depth first in children order, until `visit` returns true. The
 * objects the engine made for nodes (parts: an asset's model with all in it, a mesh, a light node's light, the
 * default lights) are not the game's: the walk goes into none of them, and visits one only when it is a Camera3D's
 * lens. A CubeCamera's six cameras draw its cube map, not the game: the walk does not go into it either.
 */
export function walkGame(tree: SceneTree, visit: (o: THREE.Object3D) => boolean | void): void {
  const walk = (o: THREE.Object3D): boolean => {
    if (isPart(o) && o !== tree.root) return o.parent instanceof Camera3D && o.parent.camera === o && visit(o) === true;
    if (visit(o) === true) return true;
    if (o.type === "CubeCamera") return false;
    for (const c of o.children) if (walk(c)) return true;
    return false;
  };
  walk(tree.scene);
}

function makeDefaultLights(): THREE.Group {
  const g = new THREE.Group();
  g.name = "default-lights";
  const hemi = new THREE.HemisphereLight("#dfefff", "#5c5145", 1.1);
  const sun = new THREE.DirectionalLight("#fff4e0", 2.4);
  sun.name = "sun";
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  const c = sun.shadow.camera;
  c.left = -20;
  c.right = 20;
  c.top = 20;
  c.bottom = -20;
  c.near = 1;
  c.far = 150;
  g.add(hemi, sun, sun.target);
  markPart(g, hemi, sun, sun.target);
  return g;
}

function followCamera(lights: THREE.Group, cam: THREE.Camera) {
  const sun = lights.getObjectByName("sun") as THREE.DirectionalLight;
  cam.updateWorldMatrix(true, false);
  const p = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
  const dir = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld);
  const focus = p.addScaledVector(dir, 12);
  sun.target.position.copy(focus);
  sun.position.copy(focus).add(new THREE.Vector3(18, 40, 24));
  sun.target.updateMatrixWorld();
}

let sky: THREE.Texture | null = null;
function defaultSky() {
  sky ??= gradient("#7fb2e5", "#dfe9f2");
  return sky;
}

let currentEngine: Engine | null = null;

/** The engine of this page (playtests use it). */
export function getEngine(): Engine | null {
  return currentEngine;
}
/** @internal */
export function setEngine(e: Engine | null) {
  currentEngine = e;
}

export { Node3D };
