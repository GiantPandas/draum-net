import * as THREE from "three";
import { Asset } from "./assets.js";
import { walkGame, type Engine } from "./engine.js";
import { natives } from "./harness/natives.js";
import { brief, inspect, scriptName, serial, type TreeEntry } from "./inspect.js";
import { MultiMesh3D } from "./multimesh.js";
import { builtinOf, builtinProps, fieldsOf, Node3D, pathOf } from "./node.js";
import { Camera3D } from "./nodes.js";
import { isPart } from "./parts.js";
import { locate } from "./trace.js";
import type { SceneTree } from "./tree.js";

/**
 * What the CLI's tree, inspect, check and frame-cost reports read from the page: the node tree with where each node
 * was made, one node in full, every scene made once, the camera and lights that draw, and the cost of drawing a frame.
 */

// ---- the node tree ---------------------------------------------------------------------------------------------------

export interface TreeNode {
  /** "" for a node with no name. */
  name: string;
  /** `Coin#3` when several nodes go by the same name (or type, for nodes with no name): how inspect reaches this one. */
  ref?: string;
  type: string;
  script?: string;
  /** Local position, left out at the origin. */
  position?: number[];
  /** Where the scene that made it was written (file:line:col), or none for a node made in code. */
  at?: string;
  asset?: string;
  status?: string;
  instances?: number;
  active?: number;
  hidden?: true;
  /** A three.js object that is not a node (inspect cannot reach it), or the rows that list them. */
  raw?: true;
  children?: TreeNode[];
  /** Children past the limit, not listed. */
  more?: number;
}

/** Raw objects listed under one node (or in tree.scene); the rest are counted. */
const RAW_LIMIT = 10;

/** The three.js objects a script put right under `o`: not nodes, and not a node's own parts (its mesh, lens, lights). */
export function rawChildren(o: THREE.Object3D): THREE.Object3D[] {
  return o.children.filter((c) => !(c instanceof Node3D) && !isPart(c));
}

/** Tree rows for raw objects, at most RAW_LIMIT, then one row that counts the rest. */
function rawRows(objs: THREE.Object3D[], at: (o: THREE.Object3D) => string): TreeNode[] {
  const rows = objs.slice(0, RAW_LIMIT).map((o) => {
    const e: TreeNode = { name: o.name, type: `${o.type} (raw)`, raw: true };
    if (o.position.lengthSq() > 0) e.position = serial(o.position) as number[];
    if (!o.visible) e.hidden = true;
    e.at = at(o);
    return e;
  });
  const more = objs.length - RAW_LIMIT;
  if (more > 0) rows.push({ name: "", type: `… ${more} more raw object${more > 1 ? "s" : ""}`, raw: true, at: "raw three.js objects" });
  return rows;
}

/** Who added each raw object to tree.scene, as the tree records it (from the scene-lifetime records, when present). */
function rawOwner(tree: SceneTree, o: THREE.Object3D): string {
  const owner = (tree as unknown as { _rawOwners?: Map<THREE.Object3D, Node3D | null> })._rawOwners?.get(o);
  return owner ? `added by ${pathOf(owner, tree.root)}` : "raw three.js object";
}

/** What a node goes by in paths and refs: its name, or its type when it has none (as Godot's tree shows it). */
const label = (n: Node3D) => n.name || n.type;

/** Every node under the root in tree order (depth first, as tree lists them and tree.find() searches). */
function allNodes(tree: SceneTree): Node3D[] {
  const out: Node3D[] = [];
  const walk = (n: Node3D) => {
    for (const c of n.getChildren()) {
      out.push(c);
      walk(c);
    }
  };
  walk(tree.root);
  return out;
}

/** The nodes by what they go by (name, or type for nodes with none), each list in tree order. */
function byLabel(tree: SceneTree): Map<string, Node3D[]> {
  const out = new Map<string, Node3D[]>();
  for (const n of allNodes(tree)) {
    const list = out.get(label(n));
    if (list) list.push(n);
    else out.set(label(n), [n]);
  }
  return out;
}

/** For each node whose name (or type) several nodes share: its ref, `Coin#3` for the third in tree order. */
function repeatedRefs(tree: SceneTree): Map<Node3D, string> {
  const refs = new Map<Node3D, string>();
  for (const [name, list] of byLabel(tree)) if (list.length > 1) list.forEach((n, i) => refs.set(n, `${name}#${i + 1}`));
  return refs;
}

/**
 * The tree under the root (autoloads and the scene): the nodes, each with the raw three.js objects a script put under
 * it after its child nodes, and last a `tree.scene (outside nodes)` entry for raw objects added to tree.scene itself.
 * A node's own parts (an asset's model, a mesh, a camera's lens, lights) are left out.
 */
export function nodeTree(tree: SceneTree, perParent = 100): TreeNode[] {
  const refs = repeatedRefs(tree);
  const walk = (n: Node3D): TreeNode => {
    const e: TreeNode = { name: n.name, type: n.type };
    const ref = refs.get(n);
    if (ref) e.ref = ref;
    const script = scriptName(n);
    if (script) e.script = script;
    if (n.position.lengthSq() > 0) e.position = serial(n.position) as number[];
    if (n._at) e.at = n._at;
    if (n instanceof Asset) {
      e.asset = n.src;
      e.status = n.status;
    }
    if (n instanceof MultiMesh3D) {
      e.asset = n.src;
      e.instances = n.count;
      e.active = n.activeCount();
    }
    if (!n.visible) e.hidden = true;
    const kids = n.getChildren();
    const raw = rawRows(rawChildren(n), () => "raw three.js object");
    if (kids.length || raw.length) {
      e.children = [...kids.slice(0, perParent).map(walk), ...raw];
      if (kids.length > perParent) e.more = kids.length - perParent;
    }
    return e;
  };
  const out = tree.root.getChildren().map(walk);
  const outside = rawChildren(tree.scene);
  if (outside.length) {
    out.push({ name: "tree.scene (outside nodes)", type: "Scene", raw: true, at: "objects added to tree.scene, not to a node", children: rawRows(outside, (o) => rawOwner(tree, o)) });
  }
  return out;
}

/** A dev page tree row for a raw three.js object: shown greyed, read-only. */
export interface RawRow {
  id: number;
  name: string;
  type: string;
}

/** The dev page's tree entry, with the raw objects under each node and, on the root, those outside nodes. */
export interface StudioEntry extends TreeEntry {
  raw?: RawRow[];
  /** Raw objects past the limit, not listed. */
  rawMore?: number;
  /** On the root: raw objects added to tree.scene itself. */
  outside?: RawRow[];
  outsideMore?: number;
  children?: StudioEntry[];
}

/** Adds the raw objects to the dev page's tree (in place), listed as `nodeTree` lists them. */
export function withRawRows(tree: SceneTree, root: TreeEntry): StudioEntry {
  const rows = (objs: THREE.Object3D[]) => objs.slice(0, RAW_LIMIT).map((o) => ({ id: o.id, name: o.name, type: o.type }));
  const nodes = new Map<number, Node3D>();
  tree.root.traverse((o) => {
    if (o instanceof Node3D) nodes.set(o.id, o);
  });
  const walk = (e: StudioEntry) => {
    const raw = rawChildren(nodes.get(e.id)!);
    if (raw.length) e.raw = rows(raw);
    if (raw.length > RAW_LIMIT) e.rawMore = raw.length - RAW_LIMIT;
    for (const c of e.children ?? []) walk(c);
  };
  walk(root);
  const out: StudioEntry = root;
  const outside = rawChildren(tree.scene);
  if (outside.length) out.outside = rows(outside);
  if (outside.length > RAW_LIMIT) out.outsideMore = outside.length - RAW_LIMIT;
  return out;
}

// ---- one node in full ------------------------------------------------------------------------------------------------

/** One node for `draum inspect`: the inspector's data (state, fields, groups…) and the rest. */
export interface NodeDetail extends Record<string, unknown> {
  name: string;
  path: string;
  type: string;
  script?: string;
  /** Global position. */
  position: unknown;
  local: { position: unknown; rotation: unknown; scale: unknown };
  visible?: false;
  /** Where the scene that made it was written, or null for a node made in code. */
  at: string | null;
  /** The `node(…)` calls that placed the scene that made it, outermost first (a level's `node(coin, …)`); empty for a node a scene made directly. */
  placedBy: string[];
  /** The built-in type's props (its public fields and setters, as the studio's inspector lists them) and their values. */
  props: Record<string, unknown>;
  fields?: Record<string, unknown>;
  groups: string[];
  signals: { name: string; handlers: number }[];
  children: { name: string; type: string; script?: string }[];
}

export interface Found {
  /** The node, or null when the ref matches none. */
  node: Node3D | null;
  /** The ref without its #n. */
  base: string;
  /** The tree's refs (`Coin#3`, or the name when it is the only one) of every node the ref without its #n matches, in tree order. */
  matches: string[];
  /** The found node's tree ref. */
  ref: string | null;
}

/** Whether a node's path ends in these names (or types, for nodes with none); `fromRoot`: the path starts at the root. */
function pathIs(tree: SceneTree, n: Node3D, parts: string[], fromRoot: boolean): boolean {
  let o: THREE.Object3D | null = n;
  for (let i = parts.length - 1; i >= 0; i--) {
    if (!(o instanceof Node3D) || o === tree.root || label(o) !== parts[i]) return false;
    o = o.parent;
  }
  return !fromRoot || o === tree.root;
}

/**
 * A node by ref, as `draum inspect` takes it: a name (`Walker`), or a path of names that ends anywhere in the tree
 * (`Walker/CollisionShape3D`, `Level/Coin`; with a leading slash it starts at the root: `/Main/Walker`). A node with no
 * name goes by its type. `#n` picks the node tree shows as `Name#n`: the n-th that goes by the name, in tree order
 * (`Coin#3`, `Level/Coin#3`). Without it, the first that matches. A name that itself has `#n` in it is found as written.
 */
export function findByRef(tree: SceneTree, ref: string): Found {
  const labels = byLabel(tree);
  const refOf = (n: Node3D) => {
    const list = labels.get(label(n))!;
    return list.length > 1 ? `${label(n)}#${list.indexOf(n) + 1}` : label(n);
  };
  const find = (base: string, index: number | null): Found => {
    const parts = base.split("/").filter(Boolean);
    const matches = parts.length ? (labels.get(parts[parts.length - 1]) ?? []).filter((n) => pathIs(tree, n, parts, base.startsWith("/"))) : [];
    const node = index === null ? (matches[0] ?? null) : (labels.get(parts[parts.length - 1])?.[index - 1] ?? null);
    const found = node && matches.includes(node) ? node : null;
    return { node: found, base, matches: matches.map(refOf), ref: found ? refOf(found) : null };
  };
  const m = ref.match(/^(.*?)#(\d+)$/);
  const asWritten = find(ref, null);
  return asWritten.node || !m ? asWritten : find(m[1], Number(m[2]));
}

/** Everything `draum inspect` prints about one node: the inspector's data, its built-in props, its signals with how many handlers, its children and where it was made. */
export function describeNode(tree: SceneTree, n: Node3D): NodeDetail {
  const rec = n as unknown as Record<string, unknown>;
  const props: Record<string, unknown> = {};
  const base = builtinOf(n.constructor);
  if (base !== Node3D) for (const k of builtinProps(base)) props[k] = brief(rec[k]);
  const refs = repeatedRefs(tree);
  const state = inspect(tree, n.id) as unknown as Pick<NodeDetail, "path" | "type" | "position" | "local" | "groups" | "fields">;
  // a three.js object in a script field reads as its type and where it is in its parent, `PerspectiveCamera at (6,
  // 2, 0)`: as a { class } value, which reports print as it is
  for (const k of Object.keys(state.fields ?? {})) {
    const v = rec[k] as THREE.Object3D | null;
    if (v?.isObject3D && !(v instanceof Node3D)) state.fields![k] = { class: `${v.type}${v.name ? ` "${v.name}"` : ""} at (${(serial(v.position) as number[]).join(", ")})` };
  }
  return {
    ...state,
    name: n.name || n.type,
    at: n._at ?? null,
    placedBy: n._sites.slice(0, -1),
    props,
    signals: n._signals ? [...n._signals].filter(([, set]) => set.size > 0).map(([name, set]) => ({ name, handlers: set.size })) : [],
    // by the ref inspect takes (Coin#3 when the name is shared)
    children: n.getChildren().map((c) => ({ name: refs.get(c) ?? label(c), type: c.type, ...(scriptName(c) ? { script: scriptName(c)! } : {}) })),
  };
}

// ---- the camera and lights that draw ---------------------------------------------------------------------------------

export interface CameraInfo {
  /** Camera3D: a Camera3D node's; tree.camera: a THREE camera a script set; raw: the first THREE camera in tree.scene; default: none. */
  source: "Camera3D" | "tree.camera" | "raw" | "default";
  /** The camera's name (a Camera3D's node name); "" for none. */
  name: string;
  /** The path of the nearest node that holds it (a Camera3D's own); null when none does (the default camera, a camera put in tree.scene). */
  path: string | null;
  /** The three.js type: PerspectiveCamera, OrthographicCamera. */
  type: string;
  /** Where the game put it, in its parent's space (a Camera3D's node position). */
  position: number[];
}

/** The camera the game draws from (`cam`, null for none: the default camera `fallback` draws), for reports. */
export function cameraInfo(tree: SceneTree, cam: THREE.Camera | null, fallback: THREE.Camera): CameraInfo {
  if (!cam) return { source: "default", name: "", path: null, type: fallback.type, position: serial(fallback.position) as number[] };
  const lens = cam.parent instanceof Camera3D && cam.parent.camera === cam ? cam.parent : null;
  let holder: THREE.Object3D | null = cam.parent;
  while (holder && !(holder instanceof Node3D)) holder = holder.parent;
  return {
    source: lens ? "Camera3D" : tree.camera === cam ? "tree.camera" : "raw",
    name: lens ? lens.name || lens.type : cam.name,
    path: holder && holder !== tree.root ? pathOf(holder, tree.root) : null,
    type: cam.type,
    position: serial((lens ?? cam).position) as number[],
  };
}

/**
 * Lights the game put in tree.scene (`new THREE.HemisphereLight()` added by a script): they turn the default lights
 * off. The lights a node made are not counted, nor those in an asset's model, as the draw finds them (walkGame).
 */
export function rawLightCount(tree: SceneTree): number {
  let n = 0;
  walkGame(tree, (o) => {
    if ((o as THREE.Light).isLight) n++;
  });
  return n;
}

// ---- every scene made once -------------------------------------------------------------------------------------------

export interface SceneMade {
  path: string;
  nodes?: number;
  error?: { message: string; at?: string };
}

/**
 * Makes every scene of the game once, as `instantiate()` does, without adding it to the tree: no ready(), no ticks. A
 * prop a scene gets wrong throws here, in any scene, not only the one that runs.
 */
export function instanceScenes(engine: Engine): SceneMade[] {
  return [...engine.scenes].map(([path, scene]) => {
    try {
      const made = scene.instantiate();
      let nodes = 0;
      made.traverse((o) => {
        if (o instanceof Node3D) nodes++;
      });
      return { path, nodes };
    } catch (e) {
      return { path, error: locate(e) };
    }
  });
}

// ---- the cost of a frame ---------------------------------------------------------------------------------------------

export interface FrameTiming {
  /** tree.prepareRender(): lights that follow the camera, instanced meshes uploading their instances. */
  prepareMs: number;
  /** The rest of the render call on the CPU (culling, sorting, issuing draw calls). */
  renderMs: number;
  /** Waiting for the GPU to finish the frame. */
  gpuMs: number;
  drawCalls: number;
  triangles: number;
}

const pixel = new Uint8Array(4);

/**
 * Draws the current state and times it. Engine.render() calls tree.prepareRender() itself, so its time is taken by
 * wrapping it on the tree for this one call. A one-pixel readPixels after the frame blocks until the GPU has drawn it,
 * which gives the GPU's share.
 */
export function timedFrame(engine: Engine): FrameTiming | null {
  const tree = engine.tree;
  const r = engine.renderer;
  if (!tree || !r) return null;
  let prepare = 0;
  const own = tree.prepareRender;
  tree.prepareRender = function (this: SceneTree) {
    const a = natives.now();
    own.call(this);
    prepare += natives.now() - a;
  };
  const start = natives.now();
  try {
    engine.render();
  } finally {
    delete (tree as unknown as Record<string, unknown>).prepareRender;
  }
  const cpu = natives.now() - start - prepare;
  const gl = r.getContext();
  const g = natives.now();
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  return { prepareMs: prepare, renderMs: cpu, gpuMs: natives.now() - g, ...engine.renderInfo() };
}

export interface FrameSummary {
  /** Frames measured: every one after the first, which compiles shaders and is kept apart. */
  frames: number;
  firstMs: number;
  width: number;
  height: number;
  avgMs: number;
  maxMs: number;
  /** Game time of the slowest frame. */
  maxAt: number;
  prepareMs: number;
  renderMs: number;
  gpuMs: number;
  drawCalls: number;
  maxDrawCalls: number;
  triangles: number;
  maxTriangles: number;
}

/** Frame timings added up over a run. */
export class FrameMeter {
  private n = 0;
  private first: number | null = null;
  private sum = { prepare: 0, render: 0, gpu: 0, total: 0, drawCalls: 0, triangles: 0 };
  private max = { total: 0, at: 0, drawCalls: 0, triangles: 0 };
  private size: [number, number] = [0, 0];

  constructor(private engine: Engine) {}

  /** Draws a frame now, timed, and counts it. */
  frame(): FrameTiming | null {
    const f = timedFrame(this.engine);
    if (!f) return null;
    const total = f.prepareMs + f.renderMs + f.gpuMs;
    const v = this.engine.renderer!.getDrawingBufferSize(new THREE.Vector2());
    this.size = [v.x, v.y];
    if (this.first === null) {
      this.first = total;
      return f;
    }
    this.n++;
    this.sum.prepare += f.prepareMs;
    this.sum.render += f.renderMs;
    this.sum.gpu += f.gpuMs;
    this.sum.total += total;
    this.sum.drawCalls += f.drawCalls;
    this.sum.triangles += f.triangles;
    if (total > this.max.total) {
      this.max.total = total;
      this.max.at = this.engine.tree?.time ?? 0;
    }
    this.max.drawCalls = Math.max(this.max.drawCalls, f.drawCalls);
    this.max.triangles = Math.max(this.max.triangles, f.triangles);
    return f;
  }

  summary(): FrameSummary | null {
    if (this.first === null) return null;
    const n = Math.max(1, this.n);
    const r = (x: number) => Math.round(x * 1000) / 1000;
    return {
      frames: this.n,
      firstMs: r(this.first),
      width: this.size[0],
      height: this.size[1],
      avgMs: r(this.sum.total / n),
      maxMs: r(this.max.total),
      maxAt: r(this.max.at),
      prepareMs: r(this.sum.prepare / n),
      renderMs: r(this.sum.render / n),
      gpuMs: r(this.sum.gpu / n),
      drawCalls: Math.round(this.sum.drawCalls / n),
      maxDrawCalls: this.max.drawCalls,
      triangles: Math.round(this.sum.triangles / n),
      maxTriangles: this.max.triangles,
    };
  }
}
