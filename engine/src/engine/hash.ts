import * as THREE from "three";
import { asEngine } from "./harness/context.js";
import { fieldsOf, Node3D } from "./node.js";
import { isPart } from "./parts.js";
import type { SceneTree } from "./tree.js";

/**
 * The game state as one hash, the proof that two runs went the same way. It covers the clock (tick, activeTick,
 * paused), the four words of the tree's random numbers, every node in tree order (path, class, position, quaternion,
 * scale, visible, and its script fields that are numbers, strings, booleans, vectors, quaternions or colours), the
 * three.js objects scripts put under nodes and in tree.scene (type and transform), the HUD's text and how many timers
 * are waiting. Numbers go in exactly: two runs that differ in the last bit of a position give different hashes.
 *
 * Recordings and test traces carry a timeline of [tick, hash]: one every 60 ticks (engine.tick takes them) and one at
 * the end (a test's is where the test ended: test.ts). A replay compares its own at each checkpoint it reaches, and
 * the ends when it stops where the recording did.
 */

const CHECKPOINT_EVERY = 60;

/** A value of the state: text, or numbers (the hash takes their bits, the snapshot their text). */
type Value = string | readonly number[];

/**
 * Takes the state. `at` starts what the values after it belong to: a node or a raw object (its name under its parent
 * and its depth, 1 under the root), or the tree's own (depth 0); with `keyed`, also its key (its path) for the
 * snapshot. `put` gives one value, named after the key; a `fixed` value comes in the same place for every node or
 * object, so the hash leaves its name out.
 */
interface Sink {
  readonly keyed: boolean;
  at(key: string, name: string, depth: number): void;
  put(name: string, value: Value, fixed?: boolean): void;
}

/** A number as text that tells every double apart (-0 too). */
const num = (x: number) => (Object.is(x, -0) ? "-0" : String(x));

/** A value as the snapshot shows it: one number plain, several as (x, y, z). */
const text = (v: Value) => (typeof v === "string" ? v : v.length === 1 ? num(v[0]) : `(${v.map(num).join(", ")})`);

/** A script field's value, or null for a kind the hash leaves out (objects, arrays, nodes, functions). */
function fieldValue(v: unknown): Value | null {
  if (typeof v === "number") return [v];
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "boolean") return String(v);
  if (v instanceof THREE.Vector3) return [v.x, v.y, v.z];
  if (v instanceof THREE.Vector2) return [v.x, v.y];
  if (v instanceof THREE.Quaternion) return [v.x, v.y, v.z, v.w];
  if (v instanceof THREE.Color) return [v.r, v.g, v.b];
  return null;
}

/** The transform of an object: position, quaternion and scale. */
function transform(o: THREE.Object3D, sink: Sink) {
  sink.put(".position", [o.position.x, o.position.y, o.position.z], true);
  sink.put(".quaternion", [o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w], true);
  sink.put(".scale", [o.scale.x, o.scale.y, o.scale.z], true);
}

/** Raw objects under `o` (not nodes, not a node's own parts), each as `<key>/<type>#<n>`. */
function raw(o: THREE.Object3D, key: string, depth: number, sink: Sink) {
  let i = 0;
  for (const c of o.children) {
    if (c instanceof Node3D || isPart(c)) continue;
    i++;
    sink.at(sink.keyed ? `${key}/${c.type}#${i}` : "", c.type, depth);
    transform(c, sink);
  }
}

/** Visits the state in a fixed order, value by value. */
function visit(tree: SceneTree, sink: Sink) {
  sink.at("", "", 0);
  sink.put("tick", [tree.tick]);
  sink.put("activeTick", [tree.activeTick]);
  sink.put("paused", String(tree.paused));
  const r = tree.random as unknown as { a: number; b: number; c: number; d: number };
  sink.put("random", `${r.a} ${r.b} ${r.c} ${r.d}`);
  // a path two nodes share gets #2, #3 … on the later ones, in tree order (the hash tells them apart by their order)
  const seen = new Map<string, number>();
  const walk = (n: Node3D, parent: string, depth: number) => {
    const name = n.name || n.type;
    let path = "";
    let key = "";
    if (sink.keyed) {
      path = key = `${parent}${name}`;
      const k = (seen.get(key) ?? 0) + 1;
      seen.set(key, k);
      if (k > 1) key += `#${k}`;
    }
    sink.at(key, name, depth);
    sink.put(" class", n.constructor.name, true);
    transform(n, sink);
    sink.put(".visible", String(n.visible), true);
    const rec = n as unknown as Record<string, unknown>;
    for (const f of fieldsOf(n)) {
      const v = fieldValue(rec[f]);
      if (v !== null) sink.put(`.${f}`, v);
    }
    raw(n, key, depth + 1, sink);
    for (const c of n.children) if (c instanceof Node3D) walk(c, `${path}/`, depth + 1);
  };
  for (const c of tree.root.children) if (c instanceof Node3D) walk(c, "", 1);
  raw(tree.scene, "tree.scene", 1, sink);
  sink.at("", "", 0);
  sink.put("ui", tree.ui.root.textContent ?? "");
  const c = tree.scheduler.counts();
  sink.put("timers", `timeout ${c.timeout}, interval ${c.interval}, raf ${c.raf}, after ${c.after}`);
}

/**
 * FNV-1a 64 over bytes, in two 32-bit lanes (hi, lo): text as its UTF-8 bytes (a lone surrogate as its own three
 * bytes), numbers as the 8 bytes of their double.
 */
class Fnv64 {
  private hi = 0xcbf29ce4;
  private lo = 0x84222325;
  /** Bytes to hash, written by text and number and hashed by flush. */
  private buf = new Uint8Array(1024);
  private view = new DataView(this.buf.buffer);
  private n = 0;

  private room(k: number) {
    if (this.n + k <= this.buf.length) return;
    this.flush();
    if (k <= this.buf.length) return;
    this.buf = new Uint8Array(k);
    this.view = new DataView(this.buf.buffer);
  }

  private flush() {
    let { hi, lo } = this;
    const b = this.buf;
    for (let i = 0; i < this.n; i++) {
      lo ^= b[i];
      // × 0x100000001b3 = × 0x1b3, plus the low lane shifted 40 bits up (into the high lane, 8 bits up); the carry is
      // the high 32 bits of lo × 0x1b3, in 16-bit halves
      const carry = ((lo >>> 16) * 0x1b3 + (((lo & 0xffff) * 0x1b3) >>> 16)) >>> 16;
      hi = (Math.imul(hi, 0x1b3) + carry + (lo << 8)) | 0;
      lo = Math.imul(lo, 0x1b3);
    }
    this.hi = hi;
    this.lo = lo;
    this.n = 0;
  }

  /** A text as UTF-8 (a NUL as 0xc0), then a 0 byte: texts in a row cannot run together. */
  text(s: string) {
    this.room(s.length * 3 + 1);
    const b = this.buf;
    let n = this.n;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 0x80) b[n++] = c || 0xc0;
      else if (c < 0x800) {
        b[n++] = 0xc0 | (c >> 6);
        b[n++] = 0x80 | (c & 0x3f);
      } else {
        b[n++] = 0xe0 | (c >> 12);
        b[n++] = 0x80 | ((c >> 6) & 0x3f);
        b[n++] = 0x80 | (c & 0x3f);
      }
    }
    b[n++] = 0;
    this.n = n;
  }

  /** Where the values after it belong: 0xff, the name as text, then the depth in two bytes. */
  at(name: string, depth: number) {
    this.room(1);
    this.buf[this.n++] = 0xff;
    this.text(name);
    this.room(2);
    this.buf[this.n++] = depth & 0xff;
    this.buf[this.n++] = depth >> 8;
  }

  /** A value: a tag (1 for text, 2 + the count for numbers), then the text, or each number's 8 bytes (every NaN as one NaN). */
  value(v: Value) {
    if (typeof v === "string") {
      this.room(1);
      this.buf[this.n++] = 1;
      this.text(v);
      return;
    }
    this.room(1 + 8 * v.length);
    this.buf[this.n++] = 2 + v.length;
    for (let i = 0; i < v.length; i++) {
      this.view.setFloat64(this.n, v[i] === v[i] ? v[i] : NaN, true);
      this.n += 8;
    }
  }

  hex(): string {
    this.flush();
    return (this.hi >>> 0).toString(16).padStart(8, "0") + (this.lo >>> 0).toString(16).padStart(8, "0");
  }
}

/** FNV-1a 64 of a text as Fnv64.text takes it, as 16 hex digits. */
export function fnv1a64(s: string): string {
  const h = new Fnv64();
  h.text(s);
  return h.hex();
}

/**
 * The game state's hash (16 hex digits). Each node goes in as its name and depth in tree order (which gives its path),
 * then its values; a value of every node (class, transform, visible) without its name.
 */
export function stateHash(tree: SceneTree): string {
  const h = new Fnv64();
  asEngine(() =>
    visit(tree, {
      keyed: false,
      at: (_key, name, depth) => h.at(name, depth),
      put: (name, v, fixed) => {
        if (!fixed) h.text(name);
        h.value(v);
      },
    }),
  );
  return h.hex();
}

/** The same state as stateHash, as a flat map: what two runs that differ differ in. */
export function stateSnapshot(tree: SceneTree): Record<string, string> {
  const out: Record<string, string> = {};
  let at = "";
  asEngine(() =>
    visit(tree, {
      keyed: true,
      at: (key) => (at = key),
      put: (name, v) => (out[at + name] = text(v)),
    }),
  );
  return out;
}

/** The first key whose value differs between two snapshots (in a's order, then b's keys a has not), or null. */
export function firstDiff(a: Record<string, string>, b: Record<string, string>): string | null {
  for (const k of Object.keys(a)) if (a[k] !== b[k]) return k;
  for (const k of Object.keys(b)) if (!(k in a)) return k;
  return null;
}

export type Timeline = [number, string][];

const timelines = new WeakMap<SceneTree, Timeline>();

/** After a tick (engine.tick): a checkpoint every 60 ticks. */
export function checkpoint(tree: SceneTree): void {
  if (tree.tick % CHECKPOINT_EVERY !== 0) return;
  const list = timelines.get(tree) ?? [];
  list.push([tree.tick, stateHash(tree)]);
  timelines.set(tree, list);
}

/** The tree's checkpoints so far. */
export function checkpoints(tree: SceneTree): Timeline {
  return [...(timelines.get(tree) ?? [])];
}

/**
 * The tree's checkpoints, then the end: the state now. The end comes last, also when a checkpoint has its tick (that
 * one was taken right after the step, the end after the loads and device entries of the boundary).
 */
export function timeline(tree: SceneTree): Timeline {
  return [...checkpoints(tree), [tree.tick, stateHash(tree)]];
}
