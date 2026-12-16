import * as THREE from "three";
import { Asset } from "./assets.js";
import { ScreenEffect } from "./effects.js";
import { MultiMesh3D } from "./multimesh.js";
import { fieldsOf, isBuiltin, Node3D, pathOf, propNames } from "./node.js";
import { MeshInstance3D } from "./nodes.js";
import { CharacterBody3D, CollisionObject3D, RigidBody3D } from "./physics.js";
import type { SceneTree } from "./tree.js";

/** Reading a running game as plain data: for traces, run summaries and the dev page's inspector. */

function r(n: number) {
  return Math.round(n * 1000) / 1000;
}

/** A value as JSON: vectors as [x, y, z], nodes by name, long arrays shortened. */
export function serial(v: unknown, depth = 0): unknown {
  if (typeof v === "number") return Number.isFinite(v) ? r(v) : String(v);
  if (v === null || typeof v === "string" || typeof v === "boolean") return v;
  if (v === undefined) return null;
  if (typeof v === "function") return undefined;
  if (v instanceof THREE.Vector3) return [r(v.x), r(v.y), r(v.z)];
  if (v instanceof THREE.Vector2) return [r(v.x), r(v.y)];
  if (v instanceof THREE.Euler) return [r(v.x), r(v.y), r(v.z)];
  if (v instanceof THREE.Quaternion) return [r(v.x), r(v.y), r(v.z), r(v.w)];
  if (v instanceof THREE.Color) return `#${v.getHexString()}`;
  if (v instanceof Node3D) return { node: v.name || v.type };
  if (v instanceof THREE.Object3D) return { object: v.name || v.type };
  if (depth > 2) return "…";
  if (ArrayBuffer.isView(v) && !(v instanceof DataView)) return serial(Array.from(v as unknown as ArrayLike<number>), depth);
  if (Array.isArray(v)) {
    const out = v.slice(0, 20).map((x) => serial(x, depth + 1));
    if (v.length > 20) out.push(`… ${v.length - 20} more`);
    return out;
  }
  if (v instanceof Set) return serial([...v], depth);
  if (v instanceof Map) return serial(Object.fromEntries(v), depth);
  if (typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 30)) {
      const s = serial(x, depth + 1);
      if (s !== undefined) out[k] = s;
    }
    return out;
  }
  return String(v);
}

/** A node by name, or by path from the root when it has a slash. */
export function findNode(tree: SceneTree, ref: string): Node3D | null {
  if (ref.includes("/")) return tree.root.getNodeOrNull(ref.startsWith("/") ? ref : "/" + ref);
  return tree.find(ref);
}

/**
 * The value of a trace expression: `player.position`, `player.coins`, `level/player.velocity.y`, `@coin` (how many nodes
 * are in the group coin), `horde.activeCount()`.
 */
export function evalPath(tree: SceneTree, expr: string): unknown {
  const dot = expr.indexOf(".");
  const ref = dot < 0 ? expr : expr.slice(0, dot);
  let v: unknown;
  if (ref.startsWith("@")) {
    // @group: how many; @group.length the same; @group.0.position the first one's
    const list = tree.getNodesInGroup(ref.slice(1));
    if (dot < 0) return list.length;
    v = list;
  } else {
    v = findNode(tree, ref);
    if (!v) return null;
  }
  if (dot >= 0) {
    for (const part of expr.slice(dot + 1).split(".")) {
      if (v === null || v === undefined) return null;
      const call = part.endsWith("()");
      const key = call ? part.slice(0, -2) : part;
      const target = v as Record<string, unknown>;
      v = target[key];
      if (call && typeof v === "function") v = (v as () => unknown).call(target);
    }
  }
  return v instanceof Node3D ? nodeState(v, tree) : serial(v);
}

/** The script class's name, when the node's class is a script rather than a built-in type. */
export function scriptName(n: Node3D): string | null {
  return isBuiltin(n.constructor) ? null : n.constructor.name || "script";
}

/** A node's state: where it is, how it moves, its script's fields. */
export function nodeState(n: Node3D, tree: SceneTree) {
  const out: Record<string, unknown> = { path: pathOf(n, tree.root), type: n.type };
  const script = scriptName(n);
  if (script) out.script = script;
  out.position = serial(n.globalPosition);
  if (n instanceof CharacterBody3D) {
    out.velocity = serial(n.velocity);
    out.onFloor = n.isOnFloor();
  } else if (n instanceof RigidBody3D) {
    out.velocity = serial(n.linearVelocity);
    out.sleeping = n.sleeping;
  }
  if (n instanceof Asset) {
    out.asset = n.src;
    out.status = n.status;
    if (n.current) out.playing = n.current;
  }
  if (n instanceof MultiMesh3D) {
    out.asset = n.src;
    out.instances = n.count;
    out.active = n.activeCount();
  }
  if (!n.visible) out.visible = false;
  const fields: Record<string, unknown> = {};
  for (const k of fieldsOf(n)) {
    const v = brief((n as unknown as Record<string, unknown>)[k]);
    if (v !== undefined) fields[k] = v;
  }
  if (Object.keys(fields).length) out.fields = fields;
  return out;
}

/** An object of a class serial() has no form for (a SpatialGrid, a material, a physics body), not a plain object. */
function classObject(v: unknown): v is object {
  if (!v || typeof v !== "object" || Array.isArray(v) || ArrayBuffer.isView(v) || v instanceof Map || v instanceof Set) return false;
  if (v instanceof THREE.Vector3 || v instanceof THREE.Vector2 || v instanceof THREE.Euler || v instanceof THREE.Quaternion || v instanceof THREE.Color || v instanceof THREE.Object3D) return false;
  const proto = Object.getPrototypeOf(v);
  return proto !== Object.prototype && proto !== null;
}

/**
 * A script field's value for reports: what serial() gives, but an object of a class as `{ class }` and a Map, a Set or
 * an array of such objects as `{ class, size }`, instead of dumped whole, also inside plain objects and arrays. A Map
 * keyed by objects is `{ class, size }` too: it has no plain form.
 */
export function brief(v: unknown, depth = 0): unknown {
  if (v instanceof Set) return [...v].some(classObject) ? { class: v.constructor.name, size: v.size } : brief([...v], depth);
  if (v instanceof Map) {
    const plain = [...v.keys()].every((k) => k === null || typeof k !== "object") && ![...v.values()].some(classObject);
    return plain ? brief(Object.fromEntries(v), depth) : { class: v.constructor.name, size: v.size };
  }
  if (classObject(v)) return { class: v.constructor?.name || "Object" };
  if (depth > 2) return serial(v, depth);
  if (Array.isArray(v)) {
    if (v.some(classObject)) return { class: "Array", size: v.length };
    const out = v.slice(0, 20).map((x) => brief(x, depth + 1));
    if (v.length > 20) out.push(`… ${v.length - 20} more`);
    return out;
  }
  if (v && typeof v === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(v))) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v).slice(0, 30)) {
      const b = brief(x, depth + 1);
      if (b !== undefined) out[k] = b;
    }
    return out;
  }
  return serial(v, depth);
}

/**
 * The nodes worth reporting at the end of a run: those with a unique name that have a script, a body or instances.
 * Nodes that share a name (coins) are counted instead.
 */
export function notableNodes(tree: SceneTree, limit = 30) {
  const byName = new Map<string, Node3D[]>();
  tree.root.traverse((o) => {
    if (!(o instanceof Node3D) || o === tree.root) return;
    const key = o.name || o.type;
    const list = byName.get(key);
    if (list) list.push(o);
    else byName.set(key, [o]);
  });
  const nodes: ReturnType<typeof nodeState>[] = [];
  const repeated: Record<string, number> = {};
  for (const [name, list] of byName) {
    if (list.length > 1) {
      if (list.some((n) => scriptName(n) || n instanceof CollisionObject3D)) repeated[name] = list.length;
      continue;
    }
    const n = list[0];
    if (!(scriptName(n) || n instanceof CharacterBody3D || n instanceof RigidBody3D || n instanceof MultiMesh3D)) continue;
    if (nodes.length < limit) nodes.push(nodeState(n, tree));
  }
  return { nodes, repeated };
}

export interface TreeEntry {
  id: number;
  name: string;
  type: string;
  script?: string;
  /** Where the scene that made it was written (`scenes/coin.scene.js:5:16`). */
  at?: string;
  /** Every `node(…)` call that made it, outermost first; empty for nodes made with `new`. */
  sites: string[];
  children?: TreeEntry[];
  /** Children not listed (a big group). */
  more?: number;
  status?: string;
}

/** The node tree for the dev page: nodes only (an asset's parts are left out), long child lists cut. */
export function snapshot(tree: SceneTree, perParent = 200): TreeEntry {
  const walk = (n: Node3D): TreeEntry => {
    const e: TreeEntry = { id: n.id, name: n.name || n.type, type: n.type, sites: [...n._sites] };
    if (n._at) e.at = n._at;
    const script = scriptName(n);
    if (script) e.script = script;
    if (n instanceof Asset) e.status = n.status;
    const kids = n.getChildren();
    if (kids.length) {
      e.children = kids.slice(0, perParent).map(walk);
      if (kids.length > perParent) e.more = kids.length - perParent;
    }
    return e;
  };
  return walk(tree.root);
}

/** The game file each script class was exported from, as far as the dev page has looked (its class list). */
export const classFiles = new WeakMap<Function, string>();

/** A node's class: its name, the class it extends, and where it comes from ("draum" or the script's file, null when not known). */
export function classOf(cls: Function): { name: string; base: string | null; from: string | null } {
  const base = Object.getPrototypeOf(cls) as Function | null;
  return { name: cls.name, base: base?.name || null, from: isBuiltin(cls) ? "draum" : (classFiles.get(cls) ?? null) };
}

/** A node's props now, as a scene writes them: every node's (the transform local, as arrays), its type's, its script's. */
export function propsNow(n: Node3D): Record<string, unknown> {
  const { node, builtin, script } = propNames(n);
  const rec = n as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of [...node, ...builtin, ...script]) {
    const v = serial(k === "groups" ? [...n.groups] : rec[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** Everything the inspector shows about one node. */
export function inspect(tree: SceneTree, id: number) {
  const n = tree.root.getObjectById(id);
  if (!(n instanceof Node3D)) return null;
  const state = nodeState(n, tree);
  const extra: Record<string, unknown> = {
    at: n._at ?? null,
    sites: [...n._sites],
    class: classOf(n.constructor),
    props: propsNow(n),
    groups: [...n.groups],
    local: { position: serial(n.position), rotation: serial(n.rotation), scale: serial(n.scale) },
    signals: n._signals ? [...n._signals.keys()] : [],
  };
  if (n instanceof Asset) {
    extra.params = serial(n.values);
    extra.clips = n.clips;
    extra.problems = n.problems.filter((p) => p.level !== "note").map((p) => `${p.level}: ${p.message}`);
    extra.header = serial(n.header);
  }
  // a shader's params as the node draws with them (defaults < params.json < its params), as an Asset's
  if ((n instanceof MeshInstance3D || n instanceof ScreenEffect) && n.shader) {
    const use = tree.host.shaders.describe(n.shader, n.params);
    if (use) extra.params = use.values;
  }
  if (n instanceof CollisionObject3D) extra.collision = { layer: n.layer, mask: n.mask };
  return { id, ...state, ...extra, editable: fieldsOf(n).filter((k) => ["number", "string", "boolean"].includes(typeof (n as unknown as Record<string, unknown>)[k])) };
}

/** Sets a script field from the inspector (numbers, strings, booleans). */
export function setField(tree: SceneTree, id: number, key: string, value: unknown) {
  const n = tree.root.getObjectById(id);
  if (!(n instanceof Node3D) || !fieldsOf(n).includes(key)) return false;
  (n as unknown as Record<string, unknown>)[key] = value;
  return true;
}
