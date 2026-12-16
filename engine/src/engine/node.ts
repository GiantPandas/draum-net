import * as THREE from "three";
import { asGame, callSite, ctx, currentOwner, stackHere } from "./harness/context.js";
import { scopeOf } from "./harness/listeners.js";
import type { Scope } from "./harness/scheduler.js";
import { withNativeRandom } from "./random.js";
import { reservedFieldError, reservedPropText } from "./reserved.js";
import type { SceneTree } from "./tree.js";

export type Vec3 = [number, number, number];
export type Props = Record<string, unknown> & {
  name?: string;
  position?: Vec3 | THREE.Vector3;
  rotation?: Vec3 | THREE.Euler;
  scale?: Vec3 | number | THREE.Vector3;
  visible?: boolean;
  groups?: string[];
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type NodeClass<T extends Node3D = Node3D> = (new () => T) & { declare?(props: Props): void };
type Handler = (...args: any[]) => void;

/**
 * @internal a signal connection. Like a listener it belongs to the node whose code connected it (owner) and goes when
 * that node leaves the tree. An ownerless one goes at the next scene change, unless its emitter is still in the tree
 * then. One the code of a node that has left made (its one-shot) goes at the next scene change. An autoload's lasts as
 * long as the tree.
 */
export interface Connection {
  emitter: Node3D;
  signal: string;
  fn: Handler;
  owner: Node3D | null;
  scope: Scope;
  /** The tree it was made in (null: made before the first start, and never removed). */
  tree: SceneTree | null;
  /** Where it was connected (the stack is read only when the handler throws). */
  at: Error;
}

/**
 * Where in the game's files a call was made, from the browser's stack: `scenes/level1.scene.js:12:5`, the line and
 * column (1-based) of the called function's name, which is how the scene source names a `node(…)` call.
 */
export function callerLocation(depth = 3): string | undefined {
  const stack = new Error().stack?.split("\n") ?? [];
  for (const line of stack.slice(depth)) {
    const m = line.match(/\/g\/\d+\/([^\s)]+?):(\d+):(\d+)/);
    if (m) return `${decodeURIComponent(m[1])}:${m[2]}:${m[3]}`;
  }
  return undefined;
}

const NO_SITES: readonly string[] = Object.freeze([]);

/**
 * The stack of where the first instance of each script class was made (reserved.ts reads its fields' lines from it),
 * as text: an Error keeps the objects of its frames, that first node among them, until its stack is read.
 */
const classStacks = new WeakMap<Function, string>();

/**
 * The base of every node: a three.js Object3D with Godot's node API. Add a node to the tree with `addChild`; it gets
 * `ready()` once, then `physicsProcess(dt)` and `process(dt)` every tick if it defines them. A node moved to another
 * parent within a tick keeps what its ready() started and does not get ready() again; one still out of the tree at the
 * end of a tick has its timers, listeners and connections stopped, and gets ready() again if it comes back.
 */
export class Node3D extends THREE.Object3D {
  /** The node's built-in type (CharacterBody3D, Area3D…); a script keeps its base type's. */
  declare type: string;
  /** The SceneTree this node is in, or null when it is not in one. */
  tree: SceneTree | null = null;
  /** Groups this node is in (`inGroup('coin')`, `tree.getNodesInGroup('coin')`). */
  readonly groups = new Set<string>();
  /** While `tree.paused`: 'always' keeps processing (a pause menu), 'pausable' stops, 'inherit' does what its parent does. */
  processMode: "inherit" | "always" | "pausable" = "inherit";
  /** @internal handlers by signal, in the order they connected */
  _signals: Map<string, Map<Handler, Connection>> | null = null;
  /** @internal set when queueFree() was called */
  _freeing = false;
  /** @internal where the scene that made this node was written */
  _at: string | undefined;
  /**
   * @internal every `node(…)` call that made this node, outermost first: a sub-scene placed in a level has the level's
   * call and the sub-scene's root call. Empty for nodes made with `new`.
   */
  _sites: readonly string[] = NO_SITES;
  /** @internal an autoload or inside one: its timers last as long as the tree */
  _autoload = false;
  /** @internal the game time when it last left a tree; null while it is in one */
  _leftAt: number | null = null;
  /** @internal ready() ran and what it started still runs: a move within a tick keeps it, cleanupLeft stops it */
  _readied = false;

  constructor() {
    super();
    this.type = "Node3D";
    const cls = new.target;
    if (builtins.has(cls)) return;
    // the first instance of each script class keeps where it was made: its fields' lines come from it
    if (!classStacks.has(cls)) classStacks.set(cls, stackHere().stack ?? "");
    // A script field named like a member of three's Object3D, of Node3D or of the node's built-in class would replace
    // what three.js and the engine keep there (three's `id` cannot be redefined at all). The class fails as it is made,
    // before its fields are set, with the field's line: in a scene, with `new` in a script, and as an autoload.
    const bad = reservedFieldError(cls, classStacks.get(cls), undefined);
    if (bad) throw bad;
  }

  // ---- the hooks a script overrides ----------------------------------------------------------------------------
  /** When the node and its children have entered the tree (children are ready first); a move within a tick keeps it. */
  ready(): void {}
  /** Every tick, before the physics step. Game logic and movement go here. */
  physicsProcess(_dt: number): void {}
  /** Every tick, after the physics step. */
  process(_dt: number): void {}
  /** When the node is about to leave the tree (freed or removed). */
  exitTree(): void {}

  // ---- the engine's own hooks (built-in nodes) ---------------------------------------------------------------------
  /** @internal top-down, as the node enters the tree */
  _enterTree(): void {}
  /** @internal bottom-up, before ready(): bodies make their physics here, once their shapes are in */
  _setup(): void {}
  /** @internal as the node leaves the tree */
  _exitTree(): void {}
  /** @internal every tick for built-ins that need it (timers, animation, sound) */
  _tick?(dt: number): void;
  /** @internal before each rendered frame (lights that follow the camera, instanced meshes) */
  _preRender?(): void;

  // ---- tree -----------------------------------------------------------------------------------------------------
  /** Adds a child. If this node is in the tree, the child enters it now: ready() runs before addChild returns. */
  addChild<T extends THREE.Object3D>(child: T): T {
    if (child.parent) {
      if (child.parent instanceof Node3D) child.parent.removeChild(child);
      else child.parent.remove(child);
    }
    this.add(child);
    if (this.tree) this.tree._enter(child);
    return child;
  }

  /** Takes a child out (and out of the tree), without freeing it: it can be added again. */
  removeChild(child: THREE.Object3D): void {
    if (child.parent !== this) return;
    if (this.tree) this.tree._exit(child);
    this.remove(child);
  }

  /** Removes this node at the end of the tick. */
  queueFree(): void {
    if (this._freeing) return;
    this._freeing = true;
    if (this.tree) this.tree._queueFree(this);
    else this.parent?.remove(this);
  }

  getParent(): Node3D | null {
    return this.parent instanceof Node3D ? this.parent : null;
  }

  /** The node's children that are nodes. */
  getChildren(): Node3D[] {
    return this.children.filter((c): c is Node3D => c instanceof Node3D);
  }

  isInsideTree(): boolean {
    return this.tree !== null;
  }

  /**
   * Calls fn after this many seconds of game time, unless this node has left the tree by then. Returns a function
   * that cancels it.
   */
  after(seconds: number, fn: () => void): () => void {
    const s = ctx.tree!.scheduler;
    const id = s.add("nodeAfter", fn, seconds, [], { owner: this, scope: "node" });
    return () => {
      s.cancel(id);
    };
  }

  /**
   * A node by path: `$('pickup')`, `$('model/lid-hinge')`, `$('../door')`. Each name is looked for among the children
   * first, then anywhere below, so paths reach the named parts inside an asset. Throws when nothing matches.
   */
  $<T = any>(path: string): T {
    const found = this.getNodeOrNull(path);
    if (!found) {
      const names = this.children.map((c) => c.name || c.type).join(", ") || "none";
      throw new Error(`no node "${path}" under "${this.name || this.type}" (its children: ${names})`);
    }
    return found as T;
  }

  getNode<T = any>(path: string): T {
    return this.$<T>(path);
  }

  getNodeOrNull<T = any>(path: string): T | null {
    let cur: THREE.Object3D | null = path.startsWith("/") ? (this.tree?.root ?? null) : this;
    for (const part of path.split("/").filter(Boolean)) {
      if (!cur) return null;
      if (part === "..") cur = cur.parent;
      else if (part === ".") continue;
      else cur = cur.children.find((c) => c.name === part) ?? cur.getObjectByName(part) ?? null;
    }
    return cur as T | null;
  }

  /** The first node with this name anywhere below this one. */
  findChild<T = any>(name: string): T | null {
    return (this.getObjectByName(name) as T) ?? null;
  }

  // ---- groups -----------------------------------------------------------------------------------------------------
  inGroup(name: string): boolean {
    return this.groups.has(name);
  }
  addToGroup(name: string): void {
    if (this.groups.has(name)) return;
    this.groups.add(name);
    this.tree?._group(this, name, true);
  }
  removeFromGroup(name: string): void {
    if (!this.groups.delete(name)) return;
    this.tree?._group(this, name, false);
  }

  // ---- signals ----------------------------------------------------------------------------------------------------
  /**
   * Connects fn to a signal. Returns a function that disconnects it. The connection belongs to the node whose code
   * connects it and goes when that node leaves the tree: a freed enemy's handler on the player's signal stops.
   */
  on(signal: string, fn: Handler): () => void {
    this._signals ??= new Map();
    let map = this._signals.get(signal);
    if (!map) this._signals.set(signal, (map = new Map()));
    if (!map.has(fn)) {
      const owner = currentOwner();
      const c: Connection = { emitter: this, signal, fn, owner, scope: scopeOf(owner), tree: ctx.tree, at: new Error() };
      map.set(fn, c);
      c.tree?._connected(c);
    }
    return () => this.off(signal, fn);
  }
  /** Connects fn for one emission only. */
  once(signal: string, fn: Handler): () => void {
    const off = this.on(signal, (...args) => {
      off();
      fn(...args);
    });
    return off;
  }
  off(signal: string, fn: Handler): void {
    const c = this._signals?.get(signal)?.get(fn);
    if (c) this._disconnect(c);
  }
  /** @internal */
  _disconnect(c: Connection): void {
    this._signals?.get(c.signal)?.delete(c.fn);
    c.tree?._disconnected(c);
  }
  /** Emits a signal: its handlers run now, in the order they connected. Custom signals need no declaration. */
  emit(signal: string, ...args: unknown[]): void {
    this.tree?._signal(this, signal, args);
    const map = this._signals?.get(signal);
    if (!map?.size) return;
    for (const c of [...map.values()]) {
      try {
        // the handler runs as the code of the node that connected it
        const r: unknown = asGame(c.owner, () => c.fn(...args));
        this.tree?._settle(r, this, handlerContext(c));
      } catch (e) {
        if (this.tree) this.tree._error(e, this, handlerContext(c));
        else throw e;
      }
    }
  }

  // ---- transforms -------------------------------------------------------------------------------------------------
  /** The node's position in world space (a new vector). Set it with [x, y, z], { x, y, z } or a Vector3. */
  get globalPosition(): THREE.Vector3 {
    this.updateWorldMatrix(true, false);
    return new THREE.Vector3().setFromMatrixPosition(this.matrixWorld);
  }
  set globalPosition(v: VectorLike) {
    const w = _world.copy(vec3(v, `${this.name || this.type}.globalPosition`));
    const p = this.parent;
    if (!p) {
      this.position.copy(w);
      return;
    }
    p.updateWorldMatrix(true, false);
    this.position.copy(p.worldToLocal(w));
  }

  /** Turns the node so its +Z faces a world point: [x, y, z], { x, y, z }, a Vector3, or x, y, z. */
  override lookAt(x: VectorLike | number, y?: number, z?: number): void {
    if (typeof x === "number") super.lookAt(x, y!, z!);
    else super.lookAt(vec3(x, `${this.name || this.type}.lookAt`, _look));
  }
}

const _world = new THREE.Vector3();
const _look = new THREE.Vector3();

/** A point or a direction as the engine's methods take it: [x, y, z], { x, y, z } or a THREE.Vector3. */
export type VectorLike = THREE.Vector3 | Vec3 | readonly number[] | { readonly x: number; readonly y: number; readonly z: number };

/**
 * `v` as a Vector3: the Vector3 itself, or `out` set from [x, y, z] or { x, y, z }. Every engine method and setter that
 * takes a point or a direction converts with this at its start, so the arrays scenes are written with work there too.
 * Do not change the vector it returns: it can be the caller's.
 */
export function vec3(v: unknown, what: string, out = new THREE.Vector3()): THREE.Vector3 {
  const w = asVec3(v, out);
  if (w) return w;
  throw new Error(`${what} must be [x, y, z], { x, y, z } or a THREE.Vector3, got ${shownValue(v)}`);
}

/** `v` as vec3 takes it, or null when it is not [x, y, z], { x, y, z } or a THREE.Vector3. */
export function asVec3(v: unknown, out: THREE.Vector3): THREE.Vector3 | null {
  if ((v as THREE.Vector3 | null)?.isVector3) return v as THREE.Vector3;
  if (Array.isArray(v)) {
    if (v.length === 3 && typeof v[0] === "number" && typeof v[1] === "number" && typeof v[2] === "number") return out.set(v[0], v[1], v[2]);
  } else if (v && typeof v === "object") {
    const o = v as { x: unknown; y: unknown; z: unknown };
    if (typeof o.x === "number" && typeof o.y === "number" && typeof o.z === "number") return out.set(o.x, o.y, o.z);
  }
  return null;
}

function shownValue(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => (typeof x === "number" ? String(x) : typeof x)).join(", ")}]`;
  if (v === null || v === undefined) return String(v);
  if (typeof v === "object") return (v as object).constructor?.name ?? "an object";
  return typeof v === "string" ? JSON.stringify(v) : `${typeof v} ${String(v)}`;
}

/** "a bodyEntered handler connected at scripts/x.js:9:5 by Enemy": the `during` of a handler's errors. */
function handlerContext(c: Connection): string {
  const site = callSite(c.at);
  let s = `a ${c.signal} handler` + (site ? ` connected at ${site}` : "");
  const o = c.owner;
  if (o) {
    s += ` by ${o.name || o.constructor.name}`;
    if (o.tree !== c.tree && o._leftAt !== null) s += `, which left the tree at ${o._leftAt.toFixed(3)} s`;
  }
  return s;
}

// ---- scene descriptions -----------------------------------------------------------------------------------------

/** A scene: a tree of node descriptions, instanced with `instantiate()` or placed in another scene with `node()`. */
export interface Scene<T extends Node3D = Node3D> {
  readonly isScene: true;
  readonly type: NodeClass | Scene;
  readonly props: Props;
  readonly children: SceneChild[];
  /** Where it was written, when known: `scenes/coin.scene.js:5:16` (the `node` of the call, 1-based line and column). */
  readonly at: string | undefined;
  /** Makes the nodes. Add them with `parent.addChild(...)`. `props` override the scene's own. */
  instantiate(props?: Props): T;
}

export type SceneChild = Scene | THREE.Object3D;

export function isScene(v: unknown): v is Scene {
  return !!v && typeof v === "object" && (v as Scene).isScene === true;
}

/**
 * Describes a node: `node(type, props, children)`. `type` is a node class (built in, or a script that extends one) or
 * another scene, which places that scene here with these props on top. Plain three.js objects can be children too;
 * they are cloned for each instance.
 */
export function node<T extends Node3D>(type: NodeClass<T> | Scene<T>, props: Props = {}, children: SceneChild[] = []): Scene<T> {
  if (!isScene(type) && !(typeof type === "function" && type.prototype instanceof Node3D) && (type as unknown) !== Node3D) {
    throw new Error(`node(): the type must be a node class (Node3D, CharacterBody3D, a script class…) or a scene, got ${describe(type)}`);
  }
  if (!props || typeof props !== "object" || Array.isArray(props)) throw new Error("node(): props must be an object");
  if (!Array.isArray(children)) throw new Error("node(): children must be an array");
  const at = callerLocation(3);
  const merged = isScene(type) ? mergeProps(type.props, props) : props;
  const root = rootClass(type);
  root.declare?.(merged);
  const scene: Scene<T> = {
    isScene: true,
    type,
    props,
    children,
    at,
    instantiate: (override?: Props) => build(scene, override, [], override) as T,
  };
  return scene;
}

function describe(v: unknown) {
  return v === null ? "null" : typeof v === "function" ? `function ${(v as { name?: string }).name || "(anonymous)"}` : typeof v;
}

function rootClass(s: NodeClass | Scene): NodeClass {
  return isScene(s) ? rootClass(s.type) : s;
}

function mergeProps(base: Props, over: Props = {}): Props {
  const out: Props = { ...base, ...over };
  if (base.groups || over.groups) out.groups = [...(base.groups ?? []), ...(over.groups ?? [])];
  return out;
}

/**
 * `outer`: the calls that placed this scene, outermost first (a level's `node(coin, …)` around coin's root call).
 * `given`: the props a script passed to instantiate(), whose values the node gets as they are.
 */
function build(scene: Scene, override?: Props, outer: readonly Scene[] = [], given?: Props): Node3D {
  const props = mergeProps(scene.props, override);
  const calls = [...outer, scene];
  let n: Node3D;
  if (isScene(scene.type)) {
    n = build(scene.type, props, calls, given);
  } else {
    const cls = scene.type;
    // a script field named like a member of three's Object3D, of Node3D or of the node's built-in class fails the
    // scene, at the field's line (the class throws as it is made), or at this node() call when that line is not known
    try {
      n = new cls();
    } catch (e) {
      throw reservedFieldError(cls, classStacks.get(cls), scene.at) ?? e;
    }
    takeNodeFields(n, scene.at);
    n._at = scene.at;
    n._sites = calls.flatMap((s) => (s.at ? [s.at] : []));
    // a prop's error names the call that wrote it: the outermost one that has it (outer props win), else the outermost
    applyProps(n, props, (key) => (calls.find((s) => Object.hasOwn(s.props, key)) ?? calls[0]).at, given);
  }
  for (const child of scene.children) {
    if (isScene(child)) n.add(build(child));
    else if (child && (child as THREE.Object3D).isObject3D) n.add((child as THREE.Object3D).clone());
    else throw new Error(`${scene.at ? scene.at + ": " : ""}a child of ${n.name || n.type} is not a node() or a three.js object`);
  }
  return n;
}

/**
 * Sets props on a node the way a scene does: transforms from [x, y, z], { x, y, z } or three's own, and any field the
 * node (or its script) has. Plain arrays and objects are copied into script fields, except the values of `given`
 * (what a script passed to instantiate(): its own objects, set as they are). `at` is where the props were written,
 * for errors: one place, or the place of each key.
 */
export function applyProps(n: Node3D, props: Props, at?: string | ((key: string) => string | undefined), given?: Props): void {
  const place = typeof at === "function" ? at : () => at;
  const whereOf = (key: string) => {
    const a = place(key);
    return `${a ? a + ": " : ""}${n.constructor.name}`;
  };
  const unknown = Object.keys(props).filter((k) => props[k] !== undefined && !(k in n));
  if (unknown.length) {
    // every bad prop of the call that wrote the first one
    const call = place(unknown[0]);
    const keys = unknown.filter((k) => place(k) === call);
    const list = keys.map((k) => `"${k}"`).join(", ");
    throw new Error(`${whereOf(keys[0])} has no ${keys.length > 1 ? "properties" : "property"} ${list} (${describeProps(n)})`);
  }
  // a props key that is no builtin prop and is named like a member of three's Object3D, of Node3D or of the node's
  // built-in class (id, type, userData…) would write over what three and the engine keep there
  for (const key of Object.keys(props)) {
    if (props[key] === undefined) continue;
    const text = reservedPropText(n.constructor, key, () => describeProps(n));
    if (text) {
      const a = place(key);
      throw new Error(`${a ? a + ": " : ""}${n.constructor.name}'s prop "${key}" ${text}`);
    }
  }
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined) continue;
    const where = whereOf(key);
    switch (key) {
      case "name":
        n.name = String(value);
        break;
      case "position":
        n.position.copy(vec3(value, `${where}.position`));
        break;
      case "rotation":
        if (value instanceof THREE.Euler) n.rotation.copy(value);
        else n.rotation.setFromVector3(vec3(value, `${where}.rotation (radians)`));
        break;
      case "scale":
        if (typeof value === "number") n.scale.setScalar(value);
        else n.scale.copy(vec3(value, `${where}.scale`));
        break;
      case "visible":
        n.visible = !!value;
        break;
      case "groups":
        if (!Array.isArray(value)) throw new Error(`${where}.groups must be a list of names`);
        for (const g of value) n.groups.add(String(g));
        break;
      default: {
        const rec = n as unknown as Record<string, unknown>;
        const cur = rec[key];
        // vectors and colours are copied into the node's own, so instances of a scene never share one
        if (cur instanceof THREE.Vector3 && Array.isArray(value)) cur.copy(vec3(value, `${where}.${key}`));
        else if (cur instanceof THREE.Vector3 && value instanceof THREE.Vector3) cur.copy(value);
        else if (cur instanceof THREE.Vector2 && Array.isArray(value)) cur.fromArray(value as number[]);
        else if (cur instanceof THREE.Vector2 && value instanceof THREE.Vector2) cur.copy(value);
        else if (cur instanceof THREE.Color && (typeof value === "string" || typeof value === "number" || value instanceof THREE.Color)) cur.set(value);
        // plain arrays and objects from the scene are copied, so a node that changes its own (waypoints.push,
        // size[1] = 2) changes no other instance's, nor the scene's for the next start
        else rec[key] = given && Object.hasOwn(given, key) ? value : copyPlain(value, new Map());
      }
    }
  }
}

/**
 * Position, rotation, scale and groups that a script class declares as fields (`position = [0, 2, 0]`,
 * `groups = ['enemy']`) work as the same props do. Such a field replaces the Vector3, Euler or Set the node keeps, which
 * three.js and the engine go on using, so the node gets its own back and takes the field's value into it. The scene
 * does this when it makes the node (its props come after), and the tree when a node made with `new` enters it. `at`
 * is where the node was written, for a value that is none of these. The vectors a built-in class keeps behind an
 * accessor of its own (ownAccessor: a body's velocity, a ray's targetPosition) are taken back the same way.
 */
export function takeNodeFields(n: Node3D, at?: string): void {
  let values: Props | null = null;
  for (const key of ["position", "rotation", "scale"] as const) {
    // three.js defines them read-only; a class field defines them again, writable
    const d = Object.getOwnPropertyDescriptor(n, key);
    if (!d?.writable) continue;
    (values ??= {})[key] = d.value;
    Object.defineProperty(n, key, { value: key === "rotation" ? eulerOf(n.quaternion) : key === "scale" ? new THREE.Vector3(1, 1, 1) : new THREE.Vector3(), configurable: true, enumerable: true });
  }
  if (!(n.groups instanceof Set)) {
    (values ??= {}).groups = n.groups;
    (n as { groups: Set<string> }).groups = new Set();
  }
  for (let p = Object.getPrototypeOf(n); p && p !== Node3D.prototype; p = Object.getPrototypeOf(p)) {
    for (const key of accessors.get(p) ?? []) {
      // a class field of the same name made it a plain value: the accessor goes back, and the value through it
      const d = Object.getOwnPropertyDescriptor(n, key);
      if (!d || !("value" in d)) continue;
      ownAccessor(n, p, key);
      (values ??= {})[key] = d.value;
    }
  }
  if (values) applyProps(n, values, at);
}

/** The accessors ownAccessor put on instances, by the prototype that has them. */
const accessors = new Map<object, string[]>();

/**
 * Defines `proto`'s accessor `key` on the node itself, as an own, enumerable property, so it lists among the node's
 * fields in its place. A script class field of the same name replaces it with a plain value; takeNodeFields puts it
 * back and sets the value through it.
 */
export function ownAccessor(n: Node3D, proto: object, key: string): void {
  const d = Object.getOwnPropertyDescriptor(proto, key)!;
  Object.defineProperty(n, key, { get: d.get, set: d.set, enumerable: true, configurable: true });
  const keys = accessors.get(proto);
  if (!keys) accessors.set(proto, [key]);
  else if (!keys.includes(key)) keys.push(key);
}

/** A new Euler kept in step with `q` both ways, as three.js links an Object3D's rotation and quaternion. */
function eulerOf(q: THREE.Quaternion): THREE.Euler {
  const e = new THREE.Euler().setFromQuaternion(q, undefined, false);
  e._onChange(() => q.setFromEuler(e, false));
  q._onChange(() => e.setFromQuaternion(q, undefined, false));
  return e;
}

/**
 * A deep copy of plain data: arrays and objects written as [] and {}, at any depth. Anything else (three.js objects,
 * class instances, functions, typed arrays, scenes) and frozen ones (`Object.freeze({ name: 'red' })`, which no node
 * can change) are passed as they are.
 */
function copyPlain(v: unknown, seen: Map<object, unknown>): unknown {
  if (!v || typeof v !== "object" || isScene(v) || (!Array.isArray(v) && Object.getPrototypeOf(v) !== Object.prototype) || Object.isFrozen(v)) return v;
  const done = seen.get(v);
  if (done) return done;
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    seen.set(v, out);
    for (const x of v) out.push(copyPlain(x, seen));
    return out;
  }
  const out: Record<string, unknown> = {};
  seen.set(v, out);
  for (const [k, x] of Object.entries(v)) out[k] = copyPlain(x, seen);
  return out;
}

// ---- a node's own fields (a script's data) ----------------------------------------------------------------------

const builtins = new Set<Function>();

/** Marks a class as a built-in node type, whose own fields are engine state rather than a script's data. */
export function builtin(cls: Function) {
  builtins.add(cls);
}
builtin(Node3D);

/** True for the engine's own node classes, false for scripts. */
export function isBuiltin(cls: Function) {
  return builtins.has(cls);
}

/** The built-in class a node class is or extends (CharacterBody3D for a Player script). */
export function builtinOf(cls: Function): new () => Node3D {
  let c: Function | null = cls;
  while (c && !builtins.has(c)) c = Object.getPrototypeOf(c);
  return (c ?? Node3D) as new () => Node3D;
}

const fresh = new Map<Function, Node3D>();
/** One new instance of a built-in, kept to read its defaults. Made without using up the game's random numbers: three gives every object a random uuid. */
export function freshOf(cls: new () => Node3D): Node3D {
  let n = fresh.get(cls);
  if (!n) {
    n = withNativeRandom(() => new cls());
    fresh.set(cls, n);
  }
  return n;
}

/** The props every node takes, whatever its type. */
export const NODE_PROPS: readonly string[] = ["name", "position", "rotation", "scale", "visible", "groups", "processMode"];

const typeProps = new Map<Function, string[]>();
/**
 * The props a built-in type takes beyond every node's: the public fields of a new instance (keys that start with `_`
 * are the engine's) and the properties it has a setter for. A built-in's TypeScript `private` fields start with `_`
 * too: at runtime they are ordinary keys.
 */
export function builtinProps(cls: new () => Node3D): string[] {
  let keys = typeProps.get(cls);
  if (!keys) {
    const base = new Set(Object.keys(freshOf(Node3D)));
    keys = Object.keys(freshOf(cls)).filter((k) => !base.has(k) && !k.startsWith("_"));
    for (let p = cls.prototype; p && p !== Node3D.prototype; p = Object.getPrototypeOf(p)) {
      for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(p))) if (d.set && !k.startsWith("_") && !keys.includes(k)) keys.push(k);
    }
    typeProps.set(cls, keys);
  }
  return keys;
}

const baseKeys = new Map<Function, Set<string>>();
/** The fields a script added to a node (Godot's exported variables): what the inspector shows and traces read. */
export function fieldsOf(n: Node3D): string[] {
  const base = builtinOf(n.constructor);
  let keys = baseKeys.get(base);
  if (!keys) {
    keys = new Set(Object.keys(freshOf(base)));
    baseKeys.set(base, keys);
  }
  return Object.keys(n).filter((k) => !keys.has(k) && !k.startsWith("_"));
}

/** Every prop a node takes, by where it comes from: every node's, its built-in type's, its script's fields. */
export function propNames(n: Node3D): { node: readonly string[]; builtin: readonly string[]; script: string[] } {
  const base = builtinOf(n.constructor);
  return { node: NODE_PROPS, builtin: base === Node3D ? [] : builtinProps(base), script: fieldsOf(n) };
}

function describeProps(n: Node3D): string {
  const { node, builtin, script } = propNames(n);
  const base = builtinOf(n.constructor);
  const parts: string[] = [];
  if (base !== n.constructor) parts.push(`${n.constructor.name}'s fields: ${script.join(", ") || "none"}`);
  if (builtin.length) parts.push(`${base.name}'s: ${builtin.join(", ")}`);
  parts.push(`every node's: ${node.join(", ")}`);
  return parts.join("; ");
}

/** The node's path from the tree's root (`level/player/model`). */
export function pathOf(n: THREE.Object3D, root?: THREE.Object3D | null): string {
  const parts: string[] = [];
  for (let o: THREE.Object3D | null = n; o && o !== root; o = o.parent) parts.unshift(o.name || o.type);
  return parts.join("/");
}
