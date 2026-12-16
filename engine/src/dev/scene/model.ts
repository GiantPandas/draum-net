import { diffIndices } from "node-diff3";
import type { Call, Outline, SceneOp } from "../../node/scene-source.ts";
import type { TreeEntry } from "../api.ts";

/**
 * How the runtime tree maps to the edited scene file. A node maps to the call of the first entry of its sites (the
 * node(…) calls that made it, outermost first) in that file; it is editable when that call is editable and no other
 * node has the same call at the same place of its sites.
 */

export interface Site {
  path: string;
  line: number;
  col: number;
  /** The call id in its file: "line:col". */
  id: string;
}

/** "scenes/level1.scene.js:102:3" → its file, line, column and call id. */
export function splitSite(site: string): Site {
  const m = /^(.*):(\d+):(\d+)$/.exec(site);
  if (!m) return { path: site, line: 0, col: 0, id: "" };
  return { path: m[1], line: Number(m[2]), col: Number(m[3]), id: `${m[2]}:${m[3]}` };
}

/** The line of a call id ("line:col"). */
const lineOf = (id: string) => Number(id.slice(0, id.indexOf(":")));

export const isSceneFile = (p: string) => /\.scene\.m?js$/.test(p);
export const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);

export interface Mapped {
  /** The call of the edited file this node is edited through; null when it is not editable. */
  call: string | null;
  editable: boolean;
  /** Why it is not editable. */
  reason?: string;
  /** Where its source is: the call that made it. */
  source?: { path: string; line: number };
  /** A scene file this node instances, or is a part of: Open sub-scene opens it. */
  sub?: string;
  /** A call of the edited file made it (editable or not). */
  own: boolean;
}

/**
 * The mapping of every node of the runtime tree (by id) to the edited scene's calls. `ids` maps the call ids of the
 * text the page was made from to the outline's, when the file changed since the page loaded (callMap); a call it
 * cannot follow is shown as changed.
 */
export function mapTree(tree: TreeEntry | null, scene: string | null, outline: Outline | null, ids?: Record<string, string | null> | null): Map<number, Mapped> {
  const out = new Map<number, Mapped>();
  if (!tree) return out;
  const all: TreeEntry[] = [];
  const walk = (e: TreeEntry) => {
    all.push(e);
    for (const c of e.children ?? []) walk(c);
  };
  walk(tree);
  const place = (e: TreeEntry) => e.sites.findIndex((s) => splitSite(s).path === scene);
  const counts = new Map<string, number>();
  for (const e of all) {
    const i = place(e);
    if (i >= 0) counts.set(`${i}|${e.sites[i]}`, (counts.get(`${i}|${e.sites[i]}`) ?? 0) + 1);
  }
  for (const e of all) {
    if (!e.sites.length) {
      out.set(e.id, { call: null, editable: false, reason: e === tree ? "the tree's root" : "made by a script while the game runs", own: false });
      continue;
    }
    const i = place(e);
    if (i < 0) {
      const s = splitSite(e.sites[0]);
      const source = { path: s.path, line: s.line };
      if (isSceneFile(s.path)) out.set(e.id, { call: null, editable: false, reason: `inside ${baseName(s.path)}: open it to edit`, source, sub: s.path, own: false });
      else out.set(e.id, { call: null, editable: false, reason: `made by ${s.path}:${s.line}`, source, own: false });
      continue;
    }
    const s = splitSite(e.sites[i]);
    const id = ids ? (ids[s.id] ?? null) : s.id;
    const call = id ? outline?.calls[id] : undefined;
    const source = { path: s.path, line: call ? lineOf(call.id) : s.line };
    const sub = call?.type.import?.path && isSceneFile(call.type.import.path) ? call.type.import.path : undefined;
    const no = (reason: string | undefined) => out.set(e.id, { call: null, editable: false, reason, source, sub, own: true });
    if (!outline) no("the scene file is loading");
    else if (!outline.ok) no(`the scene file does not parse (${outline.error?.line}:${outline.error?.column}: ${outline.error?.message})`);
    else if (!call) no("not in the file as it is now (it changed since this view loaded)");
    else if (!call.editable) no(call.reason);
    else if ((counts.get(`${i}|${e.sites[i]}`) ?? 0) > 1) no("repeated by a loop");
    else out.set(e.id, { call: call.id, editable: true, source, sub, own: true });
  }
  return out;
}

/** The runtime node made by a call of the edited scene, when it is editable. */
export function nodeOfCall(mapping: Map<number, Mapped>, call: string): number | null {
  for (const [id, m] of mapping) if (m.call === call) return id;
  return null;
}

/** A prop's literal value as written in the call, or undefined (not written, or not a plain literal). */
export function authored(call: Call | undefined, key: string): { text: string; value?: unknown; literal: boolean } | undefined {
  const e = call?.props.entries.filter((x) => x.key === key).at(-1);
  if (!e) return undefined;
  return { text: e.valueText, value: e.value, literal: "value" in e };
}

/** The literal name a call writes, or null. */
export function nameOf(call: Call | undefined): string | null {
  const v = authored(call, "name")?.value;
  return typeof v === "string" ? v : null;
}

/** `base`, or `base2`, `base3`… : the first one no sibling has. */
export function uniqueName(base: string, taken: Iterable<string>): string {
  const t = new Set(taken);
  if (!t.has(base)) return base;
  for (let i = 2; ; i++) if (!t.has(`${base}${i}`)) return `${base}${i}`;
}

/** The names the children of a call write. */
export function childNames(outline: Outline, parent: string): string[] {
  const p = outline.calls[parent];
  if (!p) return [];
  return p.children.items.flatMap((it) => (it.kind === "call" ? [nameOf(outline.calls[it.id]) ?? ""] : [])).filter(Boolean);
}

/** The call ids an op refers to. */
export function idsOf(op: SceneOp): string[] {
  switch (op.op) {
    case "add":
      return [op.parent];
    case "move":
      return [op.id, op.parent];
    default:
      return [op.id];
  }
}

/** A text of a scene file with its outline. */
export interface SceneText {
  text: string;
  outline: Outline;
}

/**
 * Where each call of `before` is in `after` (the agent wrote the file, or an edit was made), by a line diff of the two
 * texts. A call on a line the diff keeps moves with its line (same column, same type). A call on a changed run of
 * lines maps to the call of the same type in the run that replaced it, in order, when the run holds as many calls of
 * that type on both sides. Anything else is gone (null): a sibling that takes over the old line is never the answer.
 */
export function callMap(before: SceneText, after: SceneText): Record<string, string | null> {
  const a = before.text.split("\n");
  const b = after.text.split("\n");
  const hunks = diffIndices(a, b);
  const out: Record<string, string | null> = {};
  /** The hunk an old line (0-based) is in, or the new line it became. */
  const place = (line: number): { hunk: number } | { line: number } => {
    let shift = 0;
    for (let h = 0; h < hunks.length; h++) {
      const [o, n] = hunks[h].buffer1;
      if (line < o) break;
      if (line < o + n) return { hunk: h };
      shift += hunks[h].buffer2[1] - n;
    }
    return { line: line + shift };
  };
  const inRun = (calls: Call[], [o, n]: [number, number], type: string) =>
    calls.filter((c) => c.type.text === type && lineOf(c.id) - 1 >= o && lineOf(c.id) - 1 < o + n).sort((x, y) => x.start - y.start);
  const olds = Object.values(before.outline.calls);
  const news = Object.values(after.outline.calls);
  for (const c of olds) {
    const p = place(lineOf(c.id) - 1);
    if ("line" in p) {
      const id = `${p.line + 1}:${c.id.slice(c.id.indexOf(":") + 1)}`;
      out[c.id] = after.outline.calls[id]?.type.text === c.type.text ? id : null;
      continue;
    }
    const was = inRun(olds, hunks[p.hunk].buffer1, c.type.text);
    const now = inRun(news, hunks[p.hunk].buffer2, c.type.text);
    out[c.id] = was.length === now.length ? now[was.indexOf(c)].id : null;
  }
  return out;
}

/** A call's own text: its type and props, without its children. */
const ownText = (t: SceneText, c: Call) => t.text.slice(c.start, c.children.start);

/**
 * The ops written against `before`, for `after`: the same calls under their ids there. Null when a call they name is
 * gone or was changed itself (its type or props), or when an op with an index meets a children list that changed, so
 * an edit is never applied to a node the person did not pick.
 */
export function remapOps(ops: SceneOp[], before: SceneText, after: SceneText): { ops: SceneOp[]; ids: Record<string, string | null> } | null {
  const ids = callMap(before, after);
  const same = (id: string) => {
    const to = ids[id];
    return !!to && ownText(before, before.outline.calls[id]) === ownText(after, after.outline.calls[to]);
  };
  const sameItems = (from: string, to: string) => {
    const x = before.outline.calls[from].children.items;
    const y = after.outline.calls[to].children.items;
    return x.length === y.length && x.every((it, i) => (it.kind === "call" ? y[i].kind === "call" && ids[it.id] === (y[i] as { id: string }).id : y[i].kind === it.kind && (y[i] as { text: string }).text === it.text));
  };
  const out: SceneOp[] = [];
  for (const op of ops) {
    if (!idsOf(op).every((id) => before.outline.calls[id] && same(id))) return null;
    if (op.op === "add") {
      if (op.index !== undefined && !sameItems(op.parent, ids[op.parent]!)) return null;
      out.push({ ...op, parent: ids[op.parent]! });
    } else if (op.op === "move") {
      if (!sameItems(op.parent, ids[op.parent]!)) return null;
      out.push({ ...op, id: ids[op.id]!, parent: ids[op.parent]! });
    } else out.push({ ...op, id: ids[op.id]! });
  }
  return { ops: out, ids };
}

/** A class name from a node's name: "big crate" → BigCrate. */
export function className(name: string): string {
  const words = name.replace(/[^A-Za-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
  const s = words.map((w) => w[0].toUpperCase() + w.slice(1)).join("");
  return /^[A-Za-z_$]/.test(s) ? s : `Node${s}`;
}

/** The file stem of a class: MovingPlatform → moving_platform. */
export function fileStem(cls: string): string {
  return cls
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1_$2")
    .toLowerCase();
}

/** The import specifier of game file `to` from game file `from`: "./player.js", "../scripts/player.js". */
export function relativeSpec(from: string, to: string): string {
  const a = from.split("/").slice(0, -1);
  const b = to.split("/");
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  const up = a.length - i;
  const rest = b.slice(i).join("/");
  return up ? `${"../".repeat(up)}${rest}` : `./${rest}`;
}

/**
 * A script that extends `base`: the file Attach script writes. Its methods call the base class's, so a node whose
 * class is already a script keeps what that script does.
 */
export function scriptTemplate(cls: string, base: { name: string; importLine: string }): string {
  return `${base.importLine}

/** ${cls}: what it does. */
export class ${cls} extends ${base.name} {
  ready() {
    super.ready();
  }

  physicsProcess(dt) {
    super.physicsProcess(dt);
  }
}
`;
}
