import * as THREE from "three";
import { asGame, callSite, ctx, currentOwner, enterOwner, inGame, leaveOwner } from "./harness/context.js";
import { adoptElements, dropElements, elementMark, installDom } from "./harness/dom.js";
import { adoptListeners, dropListeners, installListeners, listenerMark } from "./harness/listeners.js";
import { natives } from "./harness/natives.js";
import { runsWhilePaused, Scheduler } from "./harness/scheduler.js";
import { InputState, setActiveInput } from "./input.js";
import { isScene, Node3D, pathOf, takeNodeFields, vec3, type Connection, type Scene, type VectorLike } from "./node.js";
import { isPart, markPart } from "./parts.js";
import { Physics } from "./physics.js";
import { Random } from "./random.js";
import { locate, Trace } from "./trace.js";
import type { AssetLibrary } from "./assets.js";
import type { ShaderLibrary } from "./shaders.js";
import type { Held, Ui } from "./ui.js";
import type { AudioOut } from "./audio.js";

/** What a tree needs from the engine that runs it. */
export interface TreeHost {
  assets: AssetLibrary;
  shaders: ShaderLibrary;
  ui: Ui;
  audio: AudioOut;
  /** Every scene of the game, by path from the game folder. */
  scenes: Map<string, Scene>;
  /** Scene files that did not import, by path: what changeScene to one of them reports. */
  sceneErrors: Map<string, { message: string; at?: string }>;
  renderer: THREE.WebGLRenderer | null;
}

export interface TreeOptions {
  seed: number;
  tickRate: number;
  gravity: number;
  input: InputState;
}

/** Where the timers, listeners, body elements and tree.scene objects made from some point on start. */
interface Mark {
  timers: number;
  listeners: number;
  elements: number;
  raw: number;
}

/** Built-in signals that fire often; they are counted in the trace but not listed one by one. */
const QUIET = new Set(["timeout"]);

/**
 * Godot's SceneTree: the root of the running game, its clock, its physics world, its random numbers and its groups.
 * Nodes reach it as `this.tree`.
 *
 * Lifetimes: repeating things (setInterval, requestAnimationFrame loops, event listeners, signal connections) belong
 * to the node that made them and stop when it leaves the tree. One-shots (setTimeout, tree.after) belong to the scene:
 * they fire after their node is freed, and a scene change or reload cancels them; the listeners and connections a
 * freed node's one-shot makes belong to the scene too. `this.after(seconds, fn)` belongs to its node. Autoloads keep
 * everything until the tree ends, and the methods their classes add run as their code wherever they are called from. A
 * scene change also removes what the scene's code added to tree.scene and to the page's body, and puts the HUD back as
 * ui.html has it.
 */
export class SceneTree {
  /** The top node: autoloads and the current scene are its children. */
  readonly root: Node3D;
  /** The three.js scene that renders (the root is in it). */
  readonly scene = new THREE.Scene();
  /** The scene that was changed to last. */
  current: Node3D | null = null;
  /** Its path, when it was changed to by path; null for a scene object (an imported scene). */
  currentPath: string | null = null;
  /** The scene it was made from, by path or as an object: what reloadCurrentScene makes again. */
  currentScene: Scene | null = null;
  readonly random: Random;
  readonly physics: Physics;
  readonly input: InputState;
  readonly trace = new Trace();
  /** Ticks since the start. */
  tick = 0;
  /** Ticks the tree ran unpaused: the clock of the timers of nodes that stop while it is paused. */
  activeTick = 0;
  /** Seconds of game time since the start (tick × dt). */
  time = 0;
  /** Seconds per tick. */
  readonly dt: number;
  /** Gravity along Y in m/s² (negative is down). */
  gravity: number;
  /** While true, only nodes with processMode 'always' process, and physics stands still. */
  paused = false;
  /** @internal the pause state the current tick began with: its nodes, timers and frames go by it. */
  _tickPaused = false;
  /** Set by quit(): the run is over. */
  ended: { result: unknown; tick: number; time: number } | null = null;
  private _camera: THREE.Camera | null = null;
  /** tree.camera's camera was in tree.scene at the end of a tick since it was set */
  private cameraIn = false;
  /** Timers, intervals and animation frames on game time. */
  readonly scheduler: Scheduler = new Scheduler(this);
  /**
   * What was cleaned up. Of nodes that left: timers, listeners and signal connections. At scene changes: timers
   * (sceneTimers), the scene's listeners and connections, objects in tree.scene, body elements and HUD restores.
   */
  readonly cleanup = { timers: 0, listeners: 0, signals: 0, sceneObjects: 0, elements: 0, hudRestores: 0, sceneTimers: 0 };
  /** @internal objects game code added to tree.scene itself that are still in it, and the node whose code added each (null: none). */
  readonly _rawOwners = new Map<THREE.Object3D, Node3D | null>();
  /** When each of those was added, in the order of rawCount (see Mark). */
  private rawAt = new WeakMap<THREE.Object3D, number>();
  private rawCount = 0;
  /** Where what the next autoload's constructor makes starts. */
  private autoMark: Mark;
  /** Signal connections made while this tree ran, by the node whose code made them (null: none, or the scene's). */
  private connections = new Map<Node3D | null, Set<Connection>>();
  /** Nodes that left the tree since the last cleanup. */
  private left = new Set<Node3D>();
  /** The autoloads game.js names (children of the root; nodes added to the root later are not). */
  private autoloads = new Set<Node3D>();
  /** Classes checked for async hooks. */
  private checked = new Set<Function>();

  private groups = new Map<string, Set<Node3D>>();
  private physicsNodes = new Set<Node3D>();
  private processNodes = new Set<Node3D>();
  private tickers = new Set<Node3D>();
  private renderHooks = new Set<Node3D>();
  /** Light nodes in the tree (the engine lights a scene that has none). */
  lights = 0;
  private freeQueue = new Set<Node3D>();
  private pendingScene: { scene: Scene; path: string | null } | null = null;
  /** Nodes in the tree. */
  nodeCount = 0;
  /** Hooks for the page: a node entered or left (the inspector). */
  onChange: (() => void) | null = null;

  constructor(
    readonly host: TreeHost,
    opts: TreeOptions,
  ) {
    this.dt = 1 / opts.tickRate;
    this.gravity = opts.gravity;
    this.random = new Random(opts.seed);
    this.physics = new Physics(opts.gravity, this.dt);
    this.input = opts.input;
    this.root = new Node3D();
    this.root.name = "root";
    this.root.tree = this;
    installListeners();
    installDom();
    installConsole();
    // tree.scene.add from game code records who added the object: a scene change removes it unless an autoload did.
    // A node's own objects (a light's, marked as parts) are the node's business.
    const scene = this.scene;
    scene.add = (...objs: THREE.Object3D[]) => {
      THREE.Scene.prototype.add.apply(scene, objs);
      if (inGame()) {
        const owner = currentOwner();
        for (const o of objs) {
          if (isPart(o) || o.parent !== scene) continue;
          this._rawOwners.set(o, owner);
          this.rawAt.set(o, this.rawCount++);
        }
      }
      return scene;
    };
    // an object that leaves tree.scene (scene.remove, removeFromParent, an add elsewhere) is forgotten
    scene.remove = (...objs: THREE.Object3D[]) => {
      for (const o of objs) this._rawOwners.delete(o);
      return THREE.Scene.prototype.remove.apply(scene, objs);
    };
    this._addInternal(this.root);
    this.autoMark = this.mark();
  }

  get ui(): Ui {
    return this.host.ui;
  }

  /** The canvas the game draws in (null without WebGL). */
  get canvas(): HTMLCanvasElement | null {
    return this.host.renderer?.domElement ?? null;
  }

  /** The camera that renders: the current Camera3D's, or a THREE camera a script set. */
  get camera(): THREE.Camera | null {
    return this._camera;
  }
  set camera(c: THREE.Camera | null) {
    if (c !== null && !(c as THREE.Camera).isCamera) {
      throw new Error(`tree.camera must be a THREE camera (got ${(c as { type?: string } | undefined)?.type ?? typeof c})`);
    }
    this._camera = c;
    this.cameraIn = false;
  }

  /**
   * The first THREE camera in tree.scene (depth first, in children order), and whether the scene has a light that is
   * not one of a node's own: what draws when no camera is set, and whether the default lights are needed.
   */
  findCamera(): { camera: THREE.Camera | null; rawLight: boolean } {
    let camera: THREE.Camera | null = null;
    let rawLight = false;
    const walk = (o: THREE.Object3D): boolean => {
      if (!camera && (o as THREE.Camera).isCamera) camera = o as THREE.Camera;
      if (!rawLight && (o as THREE.Light).isLight && !isPart(o)) rawLight = true;
      if (camera && rawLight) return true;
      for (const c of o.children) if (walk(c)) return true;
      return false;
    };
    walk(this.scene);
    return { camera, rawLight };
  }

  /** @internal adds the engine's own objects to tree.scene. */
  _addInternal(...objs: THREE.Object3D[]) {
    markPart(...objs);
    THREE.Scene.prototype.add.call(this.scene, ...objs);
  }

  /** Makes this tree the one Input, Math.random, timers and print() talk to. */
  activate() {
    setActiveInput(this.input);
    ctx.tree = this;
    activeTree = this;
  }

  // ---- scenes --------------------------------------------------------------------------------------------------------

  /** Switches to another scene (a path from the game folder, or a scene) at the end of this tick. */
  changeScene(target: string | Scene) {
    const failed = typeof target === "string" ? this.host.sceneErrors.get(normalise(target)) : undefined;
    if (failed) throw new Error(`the scene "${normalise(target as string)}" did not load: ${failed.at ? failed.at + ": " : ""}${failed.message}`);
    const scene = typeof target === "string" ? this.host.scenes.get(normalise(target)) : target;
    if (!scene || !isScene(scene)) {
      const known = [...this.host.scenes.keys()].join(", ") || "none";
      throw new Error(`changeScene: no scene "${String(target)}" (scenes: ${known}; scene files are named <name>.scene.js and export default node(…))`);
    }
    this.pendingScene = { scene, path: typeof target === "string" ? normalise(target) : null };
    if (!this.current) this.applyScene();
  }

  /**
   * Starts over: the same scene from a fresh instance (keeps the tick count). A scene changed to as an object
   * (`changeScene(arena)` with an imported scene) reloads too. With no scene started yet it is an error.
   */
  reloadCurrentScene() {
    if (!this.currentScene) throw new Error("reloadCurrentScene: there is no scene to reload (the first scene did not start)");
    this.changeScene(this.currentPath ?? this.currentScene);
  }

  private applyScene() {
    const next = this.pendingScene;
    if (!next) return;
    this.pendingScene = null;
    // the next scene is made first: when that throws, the current one stays as it is. What its constructors start
    // (with no owner yet), add and write in the HUD is the next scene's, so the old scene's cleanup leaves what comes
    // between these marks.
    const ui = this.host.ui;
    const from = this.mark();
    ui.hold();
    let made: Node3D;
    try {
      made = next.scene.instantiate();
    } catch (e) {
      ui.held();
      if (!this.current) this._error(e, null, `making the scene ${next.path ?? ""}`);
      else {
        const { message, at } = locate(e);
        const what = next.path ? JSON.stringify(next.path) : "a scene object";
        this._error(new Error(`changeScene(${what}) failed, so the current scene stays: ${message}`), null, undefined, { at });
      }
      return;
    }
    const held = ui.held();
    if (this.current) this.endScene(this.current, made, from, this.mark(), held);
    this.current = made;
    this.currentPath = next.path;
    this.currentScene = next.scene;
    this.trace.add({ tick: this.tick, t: this.time, kind: "scene", text: next.path ?? made.name });
    this.root.addChild(made);
  }

  /**
   * The scene change (changeScene, reloadCurrentScene). What the old scene started goes with it: as its nodes leave,
   * everything its nodes owned, then one-shot timers, the scene's listeners and connections, the objects its code added
   * to tree.scene and the elements it added to the page's body, its exitTree's included. The HUD goes back to ui.html.
   * What autoloads started, added or changed stays. `next` is made already and comes in after: what its constructors
   * started and added (from mark `from` to mark `to`) and wrote in the HUD (`held`) stays too.
   */
  private endScene(old: Node3D, next: Node3D, from: Mark, to: Mark, held: Held) {
    const ctor = (n: number, k: keyof Mark) => n >= from[k] && n < to[k];
    this.root.removeChild(old);
    // one-shot timers belong to the scene: they never fire into the next one
    this.cleanup.sceneTimers += this.scheduler.cancelScene(from.timers, to.timers);
    this.cleanup.listeners += dropListeners(this, (r) => r.scope === "scene" && !ctor(r.n, "listeners"));
    // ownerless connections go with the scene, unless their emitter outlives it (an autoload, or a node of the next
    // scene that its constructor connected); those of a node's one-shot that ran after it left go in any case
    for (const c of [...(this.connections.get(null) ?? [])]) {
      if (!c.owner && ((c.emitter.tree === this && !isInside(c.emitter, old)) || isInside(c.emitter, next))) continue;
      c.emitter._disconnect(c);
      this.cleanup.signals++;
    }
    this.cleanupLeft();
    for (const [o, owner] of [...this._rawOwners]) {
      if (owner?._autoload || ctor(this.rawAt.get(o)!, "raw")) continue;
      this.scene.remove(o);
      this.cleanup.sceneObjects++;
    }
    this.cleanup.elements += dropElements(this, (r) => !r.owner?._autoload && !ctor(r.n, "elements"));
    this.host.ui.restore(held);
    this.cleanup.hudRestores++;
  }

  // ---- the tick --------------------------------------------------------------------------------------------------------

  /**
   * Runs one tick: input, physicsProcess, the physics step and its signals, process, built-in updates, timers,
   * animation frames, frees, the scene change. Engine.tick() is its only caller: it delivers loads first. The promise
   * resolves once the code after the awaits of the tick's timer and frame callbacks has run as theirs (null: none had
   * an owner).
   */
  step(): Promise<void> | null {
    if (this.ended) return null;
    this.activate();
    return asGame(null, () => this.runTick());
  }

  private runTick(): Promise<void> | null {
    const t0 = natives.now();
    this.input.update(this.tick);
    const dt = this.dt;
    const paused = (this._tickPaused = this.paused);
    for (const n of this.physicsNodes) {
      if (n.tree !== this || (paused && !runsWhilePaused(n))) continue;
      const prev = enterOwner(n);
      try {
        this._settle(n.physicsProcess(dt), n, "physicsProcess");
      } catch (e) {
        this._error(e, n, "physicsProcess");
      } finally {
        leaveOwner(n, prev);
      }
    }
    const t1 = natives.now();
    if (!paused) {
      try {
        this.physics.step(this.root);
      } catch (e) {
        this._error(e, null, "the physics step");
      }
    }
    const t2 = natives.now();
    for (const n of this.processNodes) {
      if (n.tree !== this || (paused && !runsWhilePaused(n))) continue;
      const prev = enterOwner(n);
      try {
        this._settle(n.process(dt), n, "process");
      } catch (e) {
        this._error(e, n, "process");
      } finally {
        leaveOwner(n, prev);
      }
    }
    for (const n of this.tickers) {
      if (n.tree !== this || (paused && !runsWhilePaused(n))) continue;
      const prev = enterOwner(n);
      try {
        n._tick!(dt);
      } catch (e) {
        this._error(e, n, "its update");
      } finally {
        leaveOwner(n, prev);
      }
    }
    this.scheduler.fire(this);
    this.scheduler.frame(this);
    const chains = this.scheduler.endChains();
    for (const n of this.freeQueue) {
      if (n.parent instanceof Node3D) n.parent.removeChild(n);
      else n.parent?.remove(n);
    }
    this.freeQueue.clear();
    this.applyScene();
    this.cleanupLeft();
    this.dropRemovedCamera();
    this.tick++;
    if (!paused) this.activeTick++;
    this.time = this.tick * dt;
    const t3 = natives.now();
    this.trace.tickDone(t3 - t0, t1 - t0 + (t3 - t2), this.physics.lastMs, this.tick);
    return chains;
  }

  /**
   * Stops what nodes that left the tree and are still out of it started: their intervals, frames and this.after, their
   * listeners and their signal connections. A node moved within a tick is back in and keeps them (and its ready() does
   * not run again). Under an autoload they last as long as the tree. The connections to a node's own signals stay on
   * the node, but the tree stops holding them (so a freed node can be collected); they are held again if it comes back
   * (see track).
   */
  private cleanupLeft() {
    if (!this.left.size) return;
    const gone = new Set<Node3D>();
    for (const n of this.left) if (n.tree !== this) gone.add(n);
    this.left.clear();
    if (!gone.size) return;
    for (const n of gone) {
      // what its ready() started stops here, so ready() runs again if it comes back
      n._readied = false;
      this.cleanup.timers += this.scheduler.cancelOwner(n);
      for (const c of [...(this.connections.get(n) ?? [])]) {
        if (c.scope !== "node") continue;
        c.emitter._disconnect(c);
        this.cleanup.signals++;
      }
      for (const map of n._signals?.values() ?? []) for (const c of map.values()) this._disconnected(c);
    }
    this.cleanup.listeners += dropListeners(this, (r) => r.scope === "node" && gone.has(r.owner!));
  }

  /**
   * A raw camera a script took out of tree.scene stops being tree.camera at the end of the tick, as a node's camera
   * does when its node leaves; one moved within the tick stays, and so does one a script never added to the scene.
   */
  private dropRemovedCamera() {
    if (!this._camera) return;
    if (isInside(this._camera, this.scene)) this.cameraIn = true;
    else if (this.cameraIn) this.camera = null;
  }

  /**
   * A node enters: the tree holds the connections to its signals again. One whose owner left the tree while the node
   * was out, and was cleaned up, goes now.
   */
  private track(o: Node3D) {
    for (const map of o._signals!.values()) {
      for (const c of [...map.values()]) {
        if (c.tree !== this) continue;
        if (c.scope === "node" && c.owner!.tree !== this && !this.left.has(c.owner!)) {
          o._disconnect(c);
          this.cleanup.signals++;
        } else this._connected(c);
      }
    }
  }

  /** @internal a signal connection was made while this tree ran */
  _connected(c: Connection) {
    const key = keyOf(c);
    let set = this.connections.get(key);
    if (!set) this.connections.set(key, (set = new Set()));
    set.add(c);
  }

  /** @internal */
  _disconnected(c: Connection) {
    const key = keyOf(c);
    const set = this.connections.get(key);
    if (!set?.delete(c)) return;
    if (!set.size) this.connections.delete(key);
  }

  // ---- what scripts call -----------------------------------------------------------------------------------------------

  /** The first node with this name (depth first from the root). */
  find<T extends Node3D = any>(name: string): T | null {
    let found: Node3D | null = null;
    const walk = (o: THREE.Object3D) => {
      for (const c of o.children) {
        if (found) return;
        if (c instanceof Node3D) {
          if (c.name === name) {
            found = c;
            return;
          }
          walk(c);
        }
      }
    };
    walk(this.root);
    return found;
  }

  getNodesInGroup<T extends Node3D = any>(group: string): T[] {
    return [...(this.groups.get(group) ?? [])] as T[];
  }

  /** The first node of a group, or null. */
  getFirstNodeInGroup<T extends Node3D = any>(group: string): T | null {
    for (const n of this.groups.get(group) ?? []) return n as T;
    return null;
  }

  /**
   * Calls fn after this many seconds of game time. Returns a function that cancels it. It belongs to the scene: a scene
   * change cancels it (under an autoload it lasts as long as the tree).
   */
  after(seconds: number, fn: () => void): () => void {
    const id = this.scheduler.add("after", fn, seconds);
    return () => {
      this.scheduler.cancel(id);
    };
  }

  /**
   * Plays a sound from game.js's sounds. `at` places it in the world: [x, y, z], { x, y, z } or a Vector3 (null or
   * none: not placed). Headless runs only trace it. A name game.js does not have plays nothing and is not traced as a
   * sound: it warns, once per name.
   */
  playSound(name: string, opts: { volume?: number; at?: VectorLike | null; pitch?: number } = {}) {
    const at = opts.at == null ? undefined : vec3(opts.at, "playSound's at");
    if (!this._soundKnown(name)) return;
    this.trace.add({ tick: this.tick, t: this.time, kind: "sound", name });
    this.host.audio.play(name, { ...opts, at });
  }

  private unknownSounds = new Set<string>();
  /**
   * @internal true when game.js has the sound `name`. Else it warns once per name, at the line that asked for it (or
   * at the node() call of `n`, an AudioStreamPlayer3D, when no game code is on the stack).
   */
  _soundKnown(name: string, n?: Node3D): boolean {
    const sounds = this.host.audio.sounds;
    if (Object.hasOwn(sounds, name)) return true;
    if (!this.unknownSounds.has(name)) {
      this.unknownSounds.add(name);
      const at = callSite() ?? n?._at;
      const list = Object.keys(sounds).join(", ") || "none";
      this._warn(`no sound ${JSON.stringify(name)} in game.js sounds (sounds: ${list})${at ? ` at ${at}` : ""}`, n, { rule: "unknown-sound", at, about: name });
    }
    return false;
  }

  /** Ends the run with a result (`quit('won')`). A headless run stops here; the dev page shows it. */
  quit(result: unknown = null) {
    if (this.ended) return;
    this.ended = { result, tick: this.tick, time: this.time };
    this.trace.add({ tick: this.tick, t: this.time, kind: "quit", text: JSON.stringify(result) });
  }

  /** Prints to the console and the trace. */
  print(...args: unknown[]) {
    const text = printText(args);
    this.trace.add({ tick: this.tick, t: this.time, kind: "print", text });
    if (this.trace.echo) console.log(text);
  }

  // ---- the engine's side -------------------------------------------------------------------------------------------------

  /** @internal a subtree enters: top-down enter, then bottom-up setup and ready (children are ready first). */
  _enter(obj: THREE.Object3D) {
    asGame(null, () => this.enterHooks(obj));
    this.onChange?.();
  }

  private enterHooks(obj: THREE.Object3D) {
    const entered = new Set<Node3D>();
    const down = (o: THREE.Object3D) => {
      if (o instanceof Node3D && o.tree !== this) {
        o.tree = this;
        o._freeing = false;
        o._leftAt = null;
        o._autoload = this.underAutoload(o);
        this.nodeCount++;
        // a node made with `new` whose class declares position, rotation, scale or groups as fields
        try {
          takeNodeFields(o, o._at);
        } catch (e) {
          this._error(e, o, "entering the tree");
        }
        for (const g of o.groups) this._group(o, g, true);
        if (o.physicsProcess !== Node3D.prototype.physicsProcess) this.physicsNodes.add(o);
        if (o.process !== Node3D.prototype.process) this.processNodes.add(o);
        if (o._tick) this.tickers.add(o);
        if (o._preRender) this.renderHooks.add(o);
        if (o._signals) this.track(o);
        this.checkAsyncHooks(o);
        const prev = enterOwner(o);
        try {
          o._enterTree();
        } catch (e) {
          this._error(e, o, "entering the tree");
        } finally {
          leaveOwner(o, prev);
        }
        entered.add(o);
      }
      for (const c of [...o.children]) down(c);
    };
    down(obj);
    const up = (o: THREE.Object3D) => {
      for (const c of [...o.children]) up(c);
      if (!(o instanceof Node3D) || !entered.has(o) || o.tree !== this) return;
      const prev = enterOwner(o);
      try {
        o._setup();
      } catch (e) {
        this._error(e, o, "setting up");
      }
      // a node moved within a tick still has what its ready() started (cleanupLeft did not stop it)
      if (o._readied) {
        leaveOwner(o, prev);
        return;
      }
      o._readied = true;
      try {
        this._settle(o.ready(), o, "ready");
      } catch (e) {
        this._error(e, o, "ready");
      } finally {
        leaveOwner(o, prev);
      }
    };
    up(obj);
  }

  /**
   * @internal adds an autoload game.js names: it and the nodes below it keep their timers until the tree ends. What its
   * constructor (and its fields) started, listened to and added had no owner yet: it becomes the autoload's.
   */
  _addAutoload(n: Node3D) {
    const m = this.autoMark;
    this.scheduler.adopt(m.timers, n);
    adoptListeners(this, m.listeners, n);
    adoptElements(this, m.elements, n);
    for (const [o, owner] of this._rawOwners) if (owner === null && this.rawAt.get(o)! >= m.raw) this._rawOwners.set(o, n);
    this.host.ui.keep();
    runsAsItself(n);
    this.autoloads.add(n);
    this.root.addChild(n);
    this.autoMark = this.mark();
  }

  /** Where what is made from now on starts. */
  private mark(): Mark {
    return { timers: this.scheduler.mark(), listeners: listenerMark(), elements: elementMark(), raw: this.rawCount };
  }

  /** An autoload is a child of the root that Engine.start added as one; nodes below one are under it too. */
  private underAutoload(o: Node3D): boolean {
    let p = o.parent;
    while (p && !(p instanceof Node3D)) p = p.parent;
    if (p === this.root) return this.autoloads.has(o);
    return !!(p as Node3D | null)?._autoload;
  }

  /** Warns once per class whose process, physicsProcess or exitTree is async. */
  private checkAsyncHooks(o: Node3D) {
    const cls = o.constructor;
    if (this.checked.has(cls)) return;
    this.checked.add(cls);
    for (const m of ["process", "physicsProcess", "exitTree"] as const) {
      if (o[m] instanceof AsyncFunction) {
        this._warn(`${cls.name}.${m} is async: ticks do not wait for it, so code after its first await runs between ticks. Keep it synchronous; start loads in ready()`, o, {
          rule: "async-hook",
        });
      }
    }
  }

  /** @internal a subtree leaves: children first. */
  _exit(obj: THREE.Object3D) {
    asGame(null, () => this.exitHooks(obj));
    if (this._camera && isInside(this._camera, obj)) this._camera = null;
    this.onChange?.();
  }

  private exitHooks(obj: THREE.Object3D) {
    const up = (o: THREE.Object3D) => {
      for (const c of [...o.children]) up(c);
      if (!(o instanceof Node3D) || o.tree !== this) return;
      const prev = enterOwner(o);
      try {
        this._settle(o.exitTree(), o, "exitTree");
      } catch (e) {
        this._error(e, o, "exitTree");
      }
      try {
        o._exitTree();
      } catch (e) {
        this._error(e, o, "leaving the tree");
      } finally {
        leaveOwner(o, prev);
      }
      for (const g of o.groups) this.groups.get(g)?.delete(o);
      this.physicsNodes.delete(o);
      this.processNodes.delete(o);
      this.tickers.delete(o);
      this.renderHooks.delete(o);
      this.freeQueue.delete(o);
      o.tree = null;
      o._leftAt = this.time;
      this.left.add(o);
      this.nodeCount--;
    };
    up(obj);
  }

  /** Before a frame renders: shaders get the time and update, lights follow the camera, instanced meshes upload their instances. */
  prepareRender() {
    this.host.shaders.prepare(this);
    for (const n of this.renderHooks) {
      try {
        n._preRender!();
      } catch (e) {
        this._error(e, n, "preparing a frame");
      }
    }
  }

  /** @internal */
  _queueFree(n: Node3D) {
    this.freeQueue.add(n);
  }

  /** @internal */
  _group(n: Node3D, group: string, add: boolean) {
    let set = this.groups.get(group);
    if (add) {
      if (!set) this.groups.set(group, (set = new Set()));
      set.add(n);
    } else set?.delete(n);
  }

  /** @internal starts per-tick updates for a built-in (an animation that starts playing) */
  _ticks(n: Node3D, on: boolean) {
    if (on && n.tree === this) this.tickers.add(n);
    else this.tickers.delete(n);
  }

  /** @internal */
  _signal(n: Node3D, name: string, _args: unknown[]) {
    if (QUIET.has(name)) return;
    this.trace.add({ tick: this.tick, t: this.time, kind: "signal", node: n.name || n.type, name });
  }

  /** @internal `during` names what ran ("process", "a setTimeout set at …"); extra.at replaces the error's own site. */
  /**
   * @internal what a hook, timer, listener or signal handler of the game returned: an async one returns a promise.
   * Ticks do not wait for it, but an error after its first await is the game's error, as one before it is.
   */
  _settle(r: unknown, n: Node3D | null, during: string) {
    if (r instanceof Promise) r.catch((e) => this._error(e, n, `${during} (after an await)`));
  }

  _error(e: unknown, n: Node3D | null, during?: string, extra: { rule?: string; at?: string } = {}) {
    this.trace.error(e, this.tick, this.time, n ? pathOf(n, this.root) : undefined, during, extra);
  }

  /**
   * @internal a warning, once per rule and site (or per text when it has no rule or no site). `about` is what a warning
   * about names names (misspelt actions or a sound): such warnings are kept once per rule, site and names.
   */
  _warn(text: string, n?: Node3D, extra: { rule?: string; at?: string; about?: string } = {}) {
    const { about, ...rest } = extra;
    const added = this.trace.warn({ tick: this.tick, t: this.time, kind: "warn", node: n ? n.name || n.type : undefined, text, ...rest }, about);
    if (added && this.trace.echo) console.warn(text);
  }

  /** The tree ends: everything it started goes, autoloads' too. */
  dispose() {
    if (this.current) this.root.removeChild(this.current);
    for (const c of [...this.root.children]) this.root.removeChild(c);
    for (const n of this.left) n._readied = false;
    this.left.clear();
    this.scheduler.cancelAll();
    dropListeners(this, () => true);
    dropElements(this, () => true);
    for (const set of [...this.connections.values()]) for (const c of [...set]) c.emitter._disconnect(c);
    for (const o of [...this._rawOwners.keys()]) this.scene.remove(o);
    this.physics.dispose();
    if (ctx.tree === this) ctx.tree = null;
    if (activeTree === this) activeTree = null;
  }
}

const AsyncFunction = (async () => {}).constructor;

/** Where the tree keeps a connection: under the node whose code made it, or under null for the scene's. */
function keyOf(c: Connection): Node3D | null {
  return c.scope === "scene" ? null : c.owner;
}

/**
 * The methods an autoload's classes add to Node3D's run as its code wherever they are called from: what
 * `GameState.addScore(10)` called from a level writes in the HUD, starts or adds is the autoload's and lasts as long as
 * the tree. Node3D's methods (on, emit, addChild…) stay the caller's, and its hooks (ready, process…) run as the
 * autoload's already.
 */
function runsAsItself(n: Node3D) {
  for (let p = Object.getPrototypeOf(n); p && p !== Node3D.prototype; p = Object.getPrototypeOf(p)) {
    for (const k of Object.getOwnPropertyNames(p)) {
      if (k in Node3D.prototype || k.startsWith("_") || Object.hasOwn(n, k)) continue;
      const fn = Object.getOwnPropertyDescriptor(p, k)!.value;
      if (typeof fn !== "function") continue;
      Object.defineProperty(n, k, {
        configurable: true,
        writable: true,
        value(this: unknown, ...args: unknown[]) {
          if (ctx.owner === n || !n._autoload) return fn.apply(this, args);
          const prev = enterOwner(n);
          try {
            return fn.apply(this, args);
          } finally {
            leaveOwner(n, prev);
          }
        },
      });
    }
  }
}

/** o is `root` or below it. */
function isInside(o: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === root) return true;
  return false;
}

let activeTree: SceneTree | null = null;

/** Prints to the console and the running game's trace (Godot's print). */
export function print(...args: unknown[]) {
  if (activeTree) activeTree.print(...args);
  else console.log(...args);
}

/** The tree that is running (for code outside nodes). */
export function getTree(): SceneTree | null {
  return activeTree;
}

export function normalise(p: string): string {
  return p.replace(/^\.?\//, "").replace(/^res:\/\//, "");
}

function printText(args: unknown[]): string {
  return args.map((a) => (typeof a === "string" ? a : safeJson(a))).join(" ");
}

let consoleInstalled = false;

/**
 * console.log, info, debug and warn from the game's code are prints of the run when the trace does not echo (a
 * headless run): `run` lists them under prints with their game time, as it lists print(). Live play shows the
 * console, and a playtest's log takes the console's lines itself.
 */
function installConsole() {
  if (consoleInstalled) return;
  consoleInstalled = true;
  for (const level of ["log", "info", "debug", "warn"] as const) {
    const native = console[level];
    console[level] = function (...args: unknown[]) {
      const tree = ctx.tree;
      if (tree && inGame() && !tree.trace.echo) {
        const text = `${level === "warn" ? "warning: " : ""}${printText(args)}`;
        tree.trace.add({ tick: tree.tick, t: tree.time, kind: "print", text, fromConsole: true });
      }
      return native.apply(console, args);
    };
  }
}

function safeJson(v: unknown): string {
  if (v instanceof THREE.Vector3) return `(${round(v.x)}, ${round(v.y)}, ${round(v.z)})`;
  if (v instanceof THREE.Vector2) return `(${round(v.x)}, ${round(v.y)})`;
  if (v instanceof Node3D) return v.name || v.type;
  try {
    return JSON.stringify(v, (_k, x) => (typeof x === "number" ? round(x) : x));
  } catch {
    return String(v);
  }
}

function round(n: number) {
  return Math.round(n * 1000) / 1000;
}
