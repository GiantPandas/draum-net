import * as acorn from "acorn";
import MagicString from "magic-string";
import { allowedImport } from "../shared/importmap.js";

/**
 * The scene source codec. `outline` reads the node(…) calls of a scene file; `applyOps` edits them in place, so
 * everything an edit does not touch keeps its exact text, comments and formatting. Pure (no file system), so the
 * server and the dev page can both use it.
 *
 * A call's id is "line:col" (1-based) of its callee: the `node` of `node(…)`, or the `node` property of `draum.node(…)`.
 * V8 reports that position for the call in stack traces, so the runtime can name the call that made a node.
 */

// ---- outline ----------------------------------------------------------------------------------------------------

export interface SceneImport {
  start: number;
  end: number;
  /** The module as written: 'draum', '../scripts/player.js'. */
  from: string;
  /** The game-relative path of a relative import (scripts/player.js), null for a library. */
  path: string | null;
  default: string | null;
  namespace: string | null;
  names: { imported: string; local: string }[];
}

export interface CallType {
  text: string;
  /** The class or scene name: the identifier, or the last property of a member (draum.Node3D → Node3D). */
  name: string | null;
  kind: "identifier" | "member" | "expr";
  start: number;
  end: number;
  /** Where the name comes from, when an import binds it. A sub-scene is `{ path: "scenes/x.scene.js", imported: "default" }`. */
  import?: { from: string; path: string | null; imported: string };
}

export interface PropEntry {
  key: string;
  start: number;
  end: number;
  valueStart: number;
  valueEnd: number;
  valueText: string;
  /** Present when the value is a plain literal (numbers, strings, booleans, null, arrays and objects of those). */
  value?: unknown;
}

export interface CallProps {
  kind: "object" | "none" | "expr";
  /** For "none", start = end = where the props would go. */
  start: number;
  end: number;
  entries: PropEntry[];
  /** The object literal has a `...spread`. */
  spread: boolean;
}

export type ChildItem =
  | { kind: "call"; id: string; start: number; end: number }
  | { kind: "spread" | "expr"; start: number; end: number; text: string };

export interface CallChildren {
  kind: "array" | "none" | "expr";
  /** For "none", start = end = where the children would go. */
  start: number;
  end: number;
  items: ChildItem[];
}

export interface Call {
  id: string;
  start: number;
  end: number;
  type: CallType;
  props: CallProps;
  children: CallChildren;
  /** The call whose children array literal holds this call. */
  parent: string | null;
  /** Reached from `export default node(…)` through children array literals only. */
  inTree: boolean;
  /** inTree, and the props are an object literal or missing. */
  editable: boolean;
  reason?: string;
}

export interface Outline {
  ok: boolean;
  error?: { line: number; column: number; message: string };
  imports: SceneImport[];
  root: string | null;
  calls: Record<string, Call>;
}

// ---- ops --------------------------------------------------------------------------------------------------------

/** `from` is a library ('draum', 'three') or a game-relative path ('scripts/player.js'). A *.scene.js path is imported as its default export. */
export interface ImportSpec {
  name: string;
  from: string;
}

export type SceneOp =
  | { op: "set"; id: string; key: string; value: unknown }
  | { op: "unset"; id: string; key: string }
  | { op: "add"; parent: string; index?: number; code: string; imports?: ImportSpec[] }
  | { op: "remove"; id: string }
  | { op: "move"; id: string; parent: string; index: number }
  | { op: "duplicate"; id: string; name?: string }
  | { op: "setType"; id: string; type: string; import?: ImportSpec };

export interface OpResult {
  op: SceneOp["op"];
  /** The call the op made or changed, by its id in the returned text (null after remove). */
  id: string | null;
  /** False when the op found nothing to do (unset of a key that is not there, a move to where it is). */
  changed: boolean;
}

export interface EditResult {
  text: string;
  results: OpResult[];
  /** Every call id of the given text → its id in the returned text (null when it was removed). */
  ids: Record<string, string | null>;
}

export type SceneEditCode = "parse" | "not-found" | "not-editable" | "bad-op" | "bad-value" | "import" | "unbound";

export class SceneEditError extends Error {
  readonly code: SceneEditCode;
  /** The op that failed, and its place in the list. */
  op: SceneOp | null;
  index: number | null;
  constructor(code: SceneEditCode, message: string, op: SceneOp | null = null, index: number | null = null) {
    super(message);
    this.name = "SceneEditError";
    this.code = code;
    this.op = op;
    this.index = index;
  }
}

// ---- values -----------------------------------------------------------------------------------------------------

type Quote = "'" | '"';

/** A value as source text: numbers rounded to 4 decimals, strings in the given quotes, arrays, plain objects. */
export function formatValue(value: unknown, quote: Quote = "'"): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return String(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`${value} can not be written as a literal`);
    const r = Number(value.toFixed(4));
    return String(Object.is(r, -0) ? 0 : r);
  }
  if (typeof value === "string") return quoteString(value, quote);
  if (Array.isArray(value)) return `[${value.map((v) => formatValue(v, quote)).join(", ")}]`;
  if (typeof value === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new TypeError(`a ${proto?.constructor?.name ?? "object"} can not be written as a literal`);
    const parts = Object.entries(value as Record<string, unknown>).map(([k, v]) => `${formatKey(k, quote)}: ${formatValue(v, quote)}`);
    return parts.length ? `{ ${parts.join(", ")} }` : "{}";
  }
  throw new TypeError(`${typeof value} can not be written as a literal`);
}

/** The text of a node(…) call: `node(MeshInstance3D, { name: 'Box' })`. */
export function nodeCode(typeName: string, props: Record<string, unknown> = {}, quote: Quote = "'"): string {
  return Object.keys(props).length ? `node(${typeName}, ${formatValue(props, quote)})` : `node(${typeName})`;
}

function formatKey(key: string, quote: Quote): string {
  return /^[A-Za-z_$][\w$]*$/.test(key) ? key : quoteString(key, quote);
}

function quoteString(s: string, q: Quote): string {
  let out = q;
  for (const ch of s) {
    if (ch === q || ch === "\\") out += "\\" + ch;
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (ch === " " || ch === " " || ch.charCodeAt(0) < 0x20) out += "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0");
    else out += ch;
  }
  return out + q;
}

// ---- parsing ----------------------------------------------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = acorn.Node & Record<string, any>;

const NO_VALUE = Symbol("no value");

/** A plain literal's value, or NO_VALUE. */
function literal(n: N): unknown {
  switch (n.type) {
    case "Literal":
      return n.regex || n.bigint !== undefined ? NO_VALUE : n.value;
    case "UnaryExpression":
      return n.operator === "-" && n.argument.type === "Literal" && typeof n.argument.value === "number" ? -n.argument.value : NO_VALUE;
    case "TemplateLiteral":
      return n.expressions.length === 0 ? n.quasis[0].value.cooked : NO_VALUE;
    case "ArrayExpression": {
      const out: unknown[] = [];
      for (const e of n.elements) {
        const v = e ? literal(e) : NO_VALUE;
        if (v === NO_VALUE) return NO_VALUE;
        out.push(v);
      }
      return out;
    }
    case "ObjectExpression": {
      const out: Record<string, unknown> = {};
      for (const p of n.properties) {
        if (p.type !== "Property" || p.computed || p.kind !== "init" || p.method || p.shorthand) return NO_VALUE;
        const v = literal(p.value);
        if (v === NO_VALUE) return NO_VALUE;
        out[propKey(p)!] = v;
      }
      return out;
    }
    default:
      return NO_VALUE;
  }
}

function propKey(p: N): string | null {
  if (p.type !== "Property" || p.computed) return null;
  return p.key.type === "Identifier" ? p.key.name : String(p.key.value);
}

function posix(p: string): string | null {
  const out: string[] = [];
  for (const seg of p.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (!out.length) return null;
      out.pop();
    } else out.push(seg);
  }
  return out.join("/");
}

function dirOf(file: string): string {
  const i = file.lastIndexOf("/");
  return i < 0 ? "" : file.slice(0, i);
}

/** The game-relative path a relative import points at, or null for a library. */
function resolveSpec(file: string, spec: string): string | null {
  return spec.startsWith("./") || spec.startsWith("../") ? posix(`${dirOf(file)}/${spec}`) : null;
}

/** Folder names the files API refuses (the SKIP list of src/node/files.ts, which this pure module can not import). */
const SKIP = new Set(["node_modules", "dist", "exports", "thumbs"]);

/**
 * True for a game-relative path of a JS module, written the way the files API takes paths: `/` separators, no empty,
 * `.`-led or SKIP segments, no `\` or `:` (so no URL, `node:` name, drive or absolute path).
 */
function isModulePath(p: string): boolean {
  return /\.m?js$/.test(p) && p.split("/").every((s) => s !== "" && !s.startsWith(".") && !SKIP.has(s) && !/[\\:]/.test(s));
}

/** The import specifier for a game-relative path, written from `file`. */
function relativeSpec(file: string, target: string): string {
  const from = dirOf(file).split("/").filter(Boolean);
  const to = target.split("/");
  let i = 0;
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++;
  const up = from.length - i;
  return (up ? "../".repeat(up) : "./") + to.slice(i).join("/");
}

const NESTING = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "PropertyDefinition",
  "StaticBlock",
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "WhileStatement",
  "DoWhileStatement",
]);

const REASON_NESTED = "made in a loop or a helper function";
const REASON_NO_ROOT = "the file does not `export default node(…)`";
const REASON_NOT_LISTED = "not in a children list of the scene (a variable, a spread or an expression places it)";
const REASON_PROPS = "its props are not an object literal";
const REASON_ARGS = "its arguments use a spread";

interface Model {
  text: string;
  file: string;
  outline: Outline;
  /** id → its CallExpression. */
  nodes: Map<string, N>;
  /** id → offset of the callee, and back. */
  at: Map<string, number>;
  byOffset: Map<number, string>;
  /** Names declared at the top of the module (imports, variables, functions, classes). */
  bindings: Set<string>;
  /** The ImportDeclarations, in the order of outline.imports. */
  importNodes: N[];
  /** [start, end) of every template literal piece, so re-indenting never changes a string. */
  templates: [number, number][];
  quote: Quote;
  nl: string;
  unit: string;
}

function parseError(e: unknown): { line: number; column: number; message: string } {
  const err = e as SyntaxError & { loc?: { line: number; column: number } };
  return { line: err.loc?.line ?? 1, column: err.loc ? err.loc.column + 1 : 1, message: String(err.message).replace(/\s*\(\d+:\d+\)$/, "") };
}

function declared(p: N | null, out: Set<string>) {
  if (!p) return;
  if (p.type === "Identifier") out.add(p.name);
  else if (p.type === "ObjectPattern") for (const q of p.properties) declared(q.type === "RestElement" ? q.argument : q.value, out);
  else if (p.type === "ArrayPattern") for (const q of p.elements) declared(q, out);
  else if (p.type === "AssignmentPattern") declared(p.left, out);
  else if (p.type === "RestElement") declared(p.argument, out);
}

function build(text: string, file: string): Model {
  const ast = acorn.parse(text, { ecmaVersion: "latest", sourceType: "module", locations: true }) as unknown as N;
  const imports: SceneImport[] = [];
  const importNodes: N[] = [];
  const byLocal = new Map<string, { from: string; path: string | null; imported: string }>();
  const nodeNames = new Set<string>();
  const nsNames = new Set<string>();
  const bindings = new Set<string>();
  for (const s of ast.body as N[]) {
    if (s.type === "ImportDeclaration") {
      const from = String(s.source.value);
      const path = resolveSpec(file, from);
      const im: SceneImport = { start: s.start, end: s.end, from, path, default: null, namespace: null, names: [] };
      for (const sp of s.specifiers as N[]) {
        const local = sp.local.name as string;
        bindings.add(local);
        if (sp.type === "ImportDefaultSpecifier") {
          im.default = local;
          byLocal.set(local, { from, path, imported: "default" });
        } else if (sp.type === "ImportNamespaceSpecifier") {
          im.namespace = local;
          byLocal.set(local, { from, path, imported: "*" });
          if (from === "draum") nsNames.add(local);
        } else {
          const imported = sp.imported.type === "Identifier" ? sp.imported.name : String(sp.imported.value);
          im.names.push({ imported, local });
          byLocal.set(local, { from, path, imported });
          if (from === "draum" && imported === "node") nodeNames.add(local);
        }
      }
      imports.push(im);
      importNodes.push(s);
      continue;
    }
    const d = s.type === "ExportNamedDeclaration" || s.type === "ExportDefaultDeclaration" ? s.declaration : s;
    if (!d) continue;
    if (d.type === "VariableDeclaration") for (const v of d.declarations) declared(v.id, bindings);
    else if ((d.type === "FunctionDeclaration" || d.type === "ClassDeclaration") && d.id) bindings.add(d.id.name);
  }

  const isNodeCall = (n: N) => {
    const c = n.callee;
    if (c.type === "Identifier") return nodeNames.has(c.name);
    return c.type === "MemberExpression" && !c.computed && c.object.type === "Identifier" && nsNames.has(c.object.name) && c.property.type === "Identifier" && c.property.name === "node";
  };
  const found: { n: N; nested: boolean }[] = [];
  const templates: [number, number][] = [];
  const quotes = { "'": 0, '"': 0 };
  const visit = (n: N, nested: boolean) => {
    if (n.type === "CallExpression" && isNodeCall(n)) found.push({ n, nested });
    else if (n.type === "TemplateElement") templates.push([n.start, n.end]);
    else if (n.type === "Literal" && typeof n.value === "string") quotes[n.raw[0] as Quote]++;
    const inner = nested || NESTING.has(n.type);
    for (const k in n) {
      if (k === "loc") continue;
      const v = n[k];
      if (Array.isArray(v)) {
        for (const c of v) if (c && typeof c.type === "string") visit(c, inner);
      } else if (v && typeof v === "object" && typeof v.type === "string") visit(v, inner);
    }
  };
  visit(ast, false);

  const ids = new Map<N, string>();
  const at = new Map<string, number>();
  const byOffset = new Map<number, string>();
  const nodes = new Map<string, N>();
  for (const { n } of found) {
    const callee = n.callee.type === "MemberExpression" ? n.callee.property : n.callee;
    const id = `${callee.loc.start.line}:${callee.loc.start.column + 1}`;
    ids.set(n, id);
    at.set(id, callee.start);
    byOffset.set(callee.start, id);
    nodes.set(id, n);
  }

  const slice = (a: N) => text.slice(a.start, a.end);
  const calls: Record<string, Call> = {};
  const nested = new Map<string, boolean>();
  for (const { n, nested: inFn } of found) {
    const id = ids.get(n)!;
    nested.set(id, inFn);
    const [t, p, c] = n.arguments as (N | undefined)[];
    let type: CallType;
    if (!t) type = { text: "", name: null, kind: "expr", start: n.end - 1, end: n.end - 1 };
    else {
      const kind = t.type === "Identifier" ? "identifier" : memberChain(t) ? "member" : "expr";
      type = { text: slice(t), name: kind === "identifier" ? t.name : kind === "member" ? t.property.name : null, kind, start: t.start, end: t.end };
      const src = kind === "identifier" ? byLocal.get(t.name) : kind === "member" && t.object.type === "Identifier" ? byLocal.get(t.object.name) : undefined;
      if (src) type.import = kind === "member" ? { ...src, imported: t.property.name } : { ...src };
    }
    let props: CallProps;
    const after = t ? t.end : n.end - 1;
    if (!p) props = { kind: "none", start: after, end: after, entries: [], spread: false };
    else if (p.type === "ObjectExpression") {
      const entries: PropEntry[] = [];
      for (const q of p.properties as N[]) {
        const key = propKey(q);
        if (key === null) continue;
        const v = literal(q.value);
        const e: PropEntry = { key, start: q.start, end: q.end, valueStart: q.value.start, valueEnd: q.value.end, valueText: slice(q.value) };
        if (v !== NO_VALUE && !q.shorthand && !q.method && q.kind === "init") e.value = v;
        entries.push(e);
      }
      props = { kind: "object", start: p.start, end: p.end, entries, spread: (p.properties as N[]).some((q) => q.type === "SpreadElement") };
    } else props = { kind: "expr", start: p.start, end: p.end, entries: [], spread: false };
    let children: CallChildren;
    const afterProps = p ? p.end : after;
    if (!c) children = { kind: "none", start: afterProps, end: afterProps, items: [] };
    else if (c.type === "ArrayExpression") {
      const items: ChildItem[] = [];
      for (const e of c.elements as (N | null)[]) {
        if (!e) continue;
        const cid = ids.get(e);
        if (cid) items.push({ kind: "call", id: cid, start: e.start, end: e.end });
        else items.push({ kind: e.type === "SpreadElement" ? "spread" : "expr", start: e.start, end: e.end, text: slice(e) });
      }
      children = { kind: "array", start: c.start, end: c.end, items };
    } else children = { kind: "expr", start: c.start, end: c.end, items: [] };
    const spreadArgs = (n.arguments as N[]).slice(0, 3).some((a) => a.type === "SpreadElement");
    calls[id] = { id, start: n.start, end: n.end, type, props, children, parent: null, inTree: false, editable: false, ...(spreadArgs ? { reason: REASON_ARGS } : {}) };
  }
  for (const call of Object.values(calls)) for (const it of call.children.items) if (it.kind === "call") calls[it.id].parent = call.id;

  let root: string | null = null;
  for (const s of ast.body as N[]) if (s.type === "ExportDefaultDeclaration" && ids.has(s.declaration)) root = ids.get(s.declaration)!;
  const mark = (id: string) => {
    calls[id].inTree = true;
    for (const it of calls[id].children.items) if (it.kind === "call") mark(it.id);
  };
  if (root) mark(root);
  for (const call of Object.values(calls)) {
    if (!call.inTree) call.reason = nested.get(call.id) ? REASON_NESTED : root === null ? REASON_NO_ROOT : REASON_NOT_LISTED;
    else if (call.reason === REASON_ARGS) continue;
    else if (call.props.kind === "expr") call.reason = REASON_PROPS;
    else call.editable = true;
  }

  const indented = /^(\t+| {2,})\S/m.test(text);
  return {
    text,
    file,
    outline: { ok: true, imports, root, calls },
    nodes,
    at,
    byOffset,
    bindings,
    importNodes,
    templates,
    quote: quotes['"'] > quotes["'"] ? '"' : "'",
    nl: text.includes("\r\n") ? "\r\n" : "\n",
    unit: indented ? new MagicString(text).getIndentString() : "  ",
  };
}

function memberChain(n: N): boolean {
  if (n.type !== "MemberExpression" || n.computed || n.property.type !== "Identifier") return false;
  return n.object.type === "Identifier" || memberChain(n.object);
}

/** The node(…) calls of a scene file. `file` is its game-relative path (scenes/level1.scene.js), for resolving imports. */
export function outline(text: string, file: string): Outline {
  try {
    return build(text, file).outline;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return { ok: false, error: parseError(e), imports: [], root: null, calls: {} };
  }
}

// ---- text helpers -----------------------------------------------------------------------------------------------

const isWs = (c: string | undefined) => c !== undefined && /\s/.test(c);

/** The next position that is not whitespace or a comment. */
function skipTrivia(text: string, pos: number): number {
  for (;;) {
    if (isWs(text[pos])) pos++;
    else if (text.startsWith("//", pos)) {
      while (pos < text.length && text[pos] !== "\n" && text[pos] !== "\r") pos++;
    } else if (text.startsWith("/*", pos)) {
      const e = text.indexOf("*/", pos + 2);
      pos = e < 0 ? text.length : e + 2;
    } else return pos;
  }
}

/** The line break (or end of text) that ends this line, when only spaces and comments come before it; else null. */
function lineEnd(text: string, pos: number): number | null {
  for (;;) {
    const c = text[pos];
    if (c === " " || c === "\t") pos++;
    else if (text.startsWith("//", pos)) {
      while (pos < text.length && text[pos] !== "\n" && text[pos] !== "\r") pos++;
      return pos;
    } else if (text.startsWith("/*", pos)) {
      const e = text.indexOf("*/", pos + 2);
      if (e < 0 || /[\r\n]/.test(text.slice(pos, e))) return null;
      pos = e + 2;
    } else if (c === undefined || c === "\n" || c === "\r") return pos;
    else return null;
  }
}

function afterBreak(text: string, pos: number): number {
  if (text[pos] === "\r" && text[pos + 1] === "\n") return pos + 2;
  return text[pos] === "\n" || text[pos] === "\r" ? pos + 1 : pos;
}

function lineStart(text: string, pos: number): number {
  return text.lastIndexOf("\n", pos - 1) + 1;
}

function indentAt(text: string, pos: number): string {
  const from = lineStart(text, pos);
  let to = from;
  while (text[to] === " " || text[to] === "\t") to++;
  return text.slice(from, to);
}

function firstOnLine(text: string, pos: number): boolean {
  return /^[ \t]*$/.test(text.slice(lineStart(text, pos), pos));
}

function commaAfter(text: string, pos: number): number {
  const p = skipTrivia(text, pos);
  return text[p] === "," ? p : -1;
}

// ---- list edits -------------------------------------------------------------------------------------------------

interface Edit {
  start: number;
  end: number;
  text: string;
}

/** An array or object literal: where its brackets are and its elements. */
interface List {
  open: number;
  close: number;
  elems: { start: number; end: number }[];
}

function listOf(n: N): List {
  const elems = (n.type === "ObjectExpression" ? n.properties : n.elements) as (N | null)[];
  return { open: n.start, close: n.end - 1, elems: elems.filter((e): e is N => !!e).map((e) => ({ start: e.start, end: e.end })) };
}

function multiline(text: string, list: List): boolean {
  return /[\r\n]/.test(text.slice(list.open + 1, list.elems.length ? list.elems[0].start : list.close));
}

/**
 * Inserts an element at `index`, keeping the list's layout: one-line lists get `, x` (or `x, `); multi-line ones a
 * new line at the siblings' indent, with a trailing comma if the last element has one. The new line goes right after
 * the previous element's line, so comments above the next element stay with it. An empty object gets `{ x }`, an
 * empty array a multi-line `[\n  x,\n]`. `make(indent)` gives the element's text for the indent it lands at.
 */
function insertInList(m: Model, list: List, index: number, make: (indent: string) => string, kind: "object" | "array"): Edit[] {
  const { text, nl } = m;
  const n = list.elems.length;
  if (n === 0) {
    const blank = /^\s*$/.test(text.slice(list.open + 1, list.close));
    if (kind === "object") {
      const code = make(indentAt(text, list.open));
      return blank ? [{ start: list.open + 1, end: list.close, text: ` ${code} ` }] : [{ start: list.open + 1, end: list.open + 1, text: ` ${code},` }];
    }
    const outer = indentAt(text, list.open);
    const inner = outer + m.unit;
    return blank
      ? [{ start: list.open + 1, end: list.close, text: `${nl}${inner}${make(inner)},${nl}${outer}` }]
      : [{ start: list.open + 1, end: list.open + 1, text: `${nl}${inner}${make(inner)},` }];
  }
  const multi = multiline(text, list);
  if (index < n) {
    const next = list.elems[index];
    const prev = index > 0 ? list.elems[index - 1] : null;
    // the end of the previous element's line (or of the opening bracket's line)
    const eol = multi ? lineEnd(text, prev ? commaAfter(text, prev.end) + 1 : list.open + 1) : null;
    if (eol !== null && eol < next.start) {
      const ind = indentAt(text, (prev ?? next).start);
      return [{ start: eol, end: eol, text: `${nl}${ind}${make(ind)},` }];
    }
    if (prev) return [{ start: prev.end, end: prev.end, text: `, ${make(indentAt(text, prev.end))}` }];
    return [{ start: next.start, end: next.start, text: `${make(indentAt(text, next.start))}, ` }];
  }
  const last = list.elems[n - 1];
  if (!multi) return [{ start: last.end, end: last.end, text: `, ${make(indentAt(text, last.end))}` }];
  const ind = indentAt(text, last.start);
  const c = commaAfter(text, last.end);
  const after = c >= 0 ? c + 1 : last.end;
  const eol = lineEnd(text, after);
  if (eol !== null && eol < list.close) {
    const edits: Edit[] = c >= 0 ? [] : [{ start: last.end, end: last.end, text: "," }];
    edits.push({ start: eol, end: eol, text: `${nl}${ind}${make(ind)}${c >= 0 ? "," : ""}` });
    return edits;
  }
  // the closing bracket shares the last element's line
  return c >= 0 ? [{ start: after, end: after, text: `${nl}${ind}${make(ind)},` }] : [{ start: last.end, end: last.end, text: `,${nl}${ind}${make(ind)}` }];
}

/**
 * Removes element `i` with its comma. When it sits on its own lines, the lines go too (with a comment at the end of
 * its last line, unless `keepComment`). A list left empty becomes `[]` / `{}`.
 */
function removeFromList(m: Model, list: List, i: number, keepComment: boolean): Edit[] {
  const { text } = m;
  const n = list.elems.length;
  const e = list.elems[i];
  const c = commaAfter(text, e.end);
  const after = c >= 0 ? c + 1 : e.end;
  const eol = firstOnLine(text, e.start) ? lineEnd(text, after) : null;
  if (eol !== null && eol < list.close) {
    const from = lineStart(text, e.start);
    const to = afterBreak(text, eol);
    const comment = text.slice(after, eol).trim();
    if (n === 1 && !(keepComment && comment) && /^\s*$/.test(text.slice(list.open + 1, from) + text.slice(to, list.close))) {
      return [{ start: list.open + 1, end: list.close, text: "" }];
    }
    // between two blank lines, one of them goes too
    const blankBefore = from > 0 && /^[ \t]*\r?$/.test(text.slice(lineStart(text, from - 1), from - 1));
    const blankAfter = /^[ \t]*\r?\n/.exec(text.slice(to));
    const edits: Edit[] =
      keepComment && comment
        ? [{ start: e.start, end: after + text.slice(after, eol).search(/\S/), text: "" }]
        : [{ start: from, end: blankBefore && blankAfter ? to + blankAfter[0].length : to, text: "" }];
    if (c < 0 && i > 0) {
      const pc = commaAfter(text, list.elems[i - 1].end);
      if (pc >= 0) edits.push({ start: pc, end: pc + 1, text: "" });
    }
    return edits;
  }
  const next = list.elems[i + 1];
  if (next && !/[\r\n]/.test(text.slice(e.end, next.start))) return [{ start: e.start, end: next.start, text: "" }];
  if (i > 0) return [{ start: list.elems[i - 1].end, end: e.end, text: "" }];
  if (next) return [{ start: e.start, end: next.start, text: "" }];
  if (/^\s*$/.test(text.slice(list.open + 1, e.start) + text.slice(after, list.close))) return [{ start: list.open + 1, end: list.close, text: "" }];
  return [{ start: e.start, end: after, text: "" }];
}

/** The text of [start, end) with its continuation lines moved from indent `from` to `to` (template strings untouched). */
function reindent(m: Model, start: number, end: number, from: string, to: string): string {
  const t = m.text.slice(start, end);
  if (from === to) return t;
  let off = start;
  return t
    .split("\n")
    .map((line, k) => {
      const abs = off;
      off += line.length + 1;
      if (k === 0 || m.templates.some(([a, b]) => abs > a && abs <= b)) return line;
      return line.startsWith(from) ? to + line.slice(from.length) : line;
    })
    .join("\n");
}

/** Code given by the client: continuation lines get the indent it lands at. */
function indentLines(code: string, indent: string, nl: string): string {
  return code
    .split(/\r?\n/)
    .map((l, k) => (k === 0 || l === "" ? l : indent + l))
    .join(nl);
}

// ---- applying ---------------------------------------------------------------------------------------------------

type IdMap = (id: string) => string | null;

interface Step {
  m: Model;
  map: IdMap;
  /** The call the op made or changed, in the new text. */
  id: string | null;
  changed: boolean;
}

const same: IdMap = (id) => id;
const compose = (a: IdMap, b: IdMap): IdMap => (id) => {
  const x = a(id);
  return x === null ? null : b(x);
};

/**
 * Applies non-overlapping edits and parses the result. The id map follows every call that was not inside an edit;
 * `moved` names a range whose calls were cut and inserted elsewhere, and where to find them after.
 */
function commit(m: Model, edits: Edit[], moved?: { start: number; end: number; find: (m2: Model, map: IdMap) => { start: number; end: number } | null }) {
  const order = edits
    .map((e, i) => ({ ...e, i }))
    .sort((a, b) => a.start - b.start || Number(a.end > a.start) - Number(b.end > b.start) || a.i - b.i);
  let reach = 0;
  for (const e of order) {
    if (e.start < reach) throw new Error(`scene-source: overlapping edits at ${e.start}`);
    reach = Math.max(reach, e.end);
  }
  const s = new MagicString(m.text);
  for (const e of order) {
    if (e.end === e.start) s.appendLeft(e.start, e.text);
    else if (e.text === "") s.remove(e.start, e.end);
    else s.update(e.start, e.end, e.text);
  }
  const text = s.toString();
  let m2: Model;
  try {
    m2 = build(text, m.file);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    const err = parseError(e);
    throw new SceneEditError("parse", `the edit would not parse (${err.line}:${err.column}: ${err.message})`);
  }
  const shift = (p: number): number | null => {
    let d = 0;
    for (const e of order) {
      if (e.end > e.start) {
        if (p >= e.start && p < e.end) return null;
        if (e.end <= p) d += e.text.length - (e.end - e.start);
      } else if (e.start <= p) d += e.text.length;
    }
    return p + d;
  };
  const base: IdMap = (id) => {
    const p = m.at.get(id);
    const q = p === undefined ? null : shift(p);
    return q === null ? null : (m2.byOffset.get(q) ?? null);
  };
  if (!moved) return { m: m2, map: base };
  const inside = (mm: Model, r: { start: number; end: number }) =>
    [...mm.at].filter(([, p]) => p >= r.start && p < r.end).sort((a, b) => a[1] - b[1]).map(([id]) => id);
  const olds = inside(m, moved);
  const to = moved.find(m2, base);
  const news = to ? inside(m2, to) : [];
  if (olds.length !== news.length) throw new Error("scene-source: the moved calls were not found after the move");
  const movedMap = new Map(olds.map((id, k) => [id, news[k]]));
  return { m: m2, map: (id: string) => (movedMap.has(id) ? movedMap.get(id)! : base(id)) };
}

function editable(m: Model, id: string): Call {
  const c = m.outline.calls[id];
  if (!c) throw new SceneEditError("not-found", `no node(…) call at ${id} in ${m.file}`);
  if (!c.editable) throw new SceneEditError("not-editable", `${id} can not be edited: ${c.reason}`);
  return c;
}

/** The parent's children list and the call's place in it. */
function slot(m: Model, c: Call): { list: List; index: number } {
  const list = listOf(m.nodes.get(c.parent!)!.arguments[2]);
  const index = m.outline.calls[c.parent!].children.items.findIndex((it) => it.kind === "call" && it.id === c.id);
  return { list, index };
}

function checkIndex(index: number, max: number) {
  if (!Number.isInteger(index) || index < 0 || index > max) throw new SceneEditError("bad-op", `index ${index} is out of range (0 to ${max})`);
}

function childrenList(parent: Call): void {
  if (parent.children.kind === "expr") throw new SceneEditError("not-editable", `${parent.id} can not take children: its children are not an array literal`);
}

/** Inserts a child at `index` of the parent's children, creating `{}` props and the array when missing. */
function insertChild(m: Model, parent: Call, index: number, make: (indent: string) => string): Edit[] {
  if (parent.children.kind === "array") return insertInList(m, listOf(m.nodes.get(parent.id)!.arguments[2]), index, make, "array");
  const pos = parent.children.start;
  const outer = indentAt(m.text, pos);
  const inner = outer + m.unit;
  return [{ start: pos, end: pos, text: `${parent.props.kind === "none" ? ", {}" : ""}, [${m.nl}${inner}${make(inner)},${m.nl}${outer}]` }];
}

function parseExpr(code: string, what: string): N {
  let e: N;
  try {
    e = acorn.parseExpressionAt(code, 0, { ecmaVersion: "latest", sourceType: "module" }) as unknown as N;
  } catch (err) {
    throw new SceneEditError("bad-op", `the ${what} does not parse: ${parseError(err).message}`);
  }
  if (skipTrivia(code, e.end) < code.length) throw new SceneEditError("bad-op", `the ${what} must be one expression`);
  return e;
}

/** A type expression the codec writes: a name or a dotted name, so it is one argument and names something. */
function checkType(t: N | undefined, text: string): asserts t is N {
  if (!t || (t.type !== "Identifier" && !memberChain(t))) {
    throw new SceneEditError("bad-op", `the type must be a name or a dotted name (Player, draum.Area3D), not ${t ? text.slice(t.start, t.end) : "nothing"}`);
  }
}

/** The new call's type must be a name the file has (an import or a declaration). */
function checkBound(m: Model, id: string) {
  let n = m.nodes.get(id)!.arguments[0] as N | undefined;
  checkType(n, m.text);
  while (n.type === "MemberExpression") n = n.object as N;
  if (!m.bindings.has(n.name)) throw new SceneEditError("unbound", `${n.name} is not imported or declared in ${m.file}; pass it in imports`);
}

/** Edits that import each name once: into an existing import of that module, or a new line after the last import. */
function importEdits(m: Model, specs: ImportSpec[]): Edit[] {
  const { text, nl, quote } = m;
  const decls = m.importNodes;
  const groups = new Map<string, { lib: boolean; spec: string; path: string | null; def: string | null; names: string[] }>();
  for (const s of specs) {
    if (!s || typeof s.name !== "string" || !/^[A-Za-z_$][\w$]*$/.test(s.name) || typeof s.from !== "string") {
      throw new SceneEditError("bad-op", `an import needs a name and a from: ${JSON.stringify(s)}`);
    }
    const lib = allowedImport(s.from);
    const path = lib ? null : s.from;
    if (!lib && !isModulePath(s.from)) {
      throw new SceneEditError("import", `${s.from} is not a library or a game-relative path to a .js file (like scripts/player.js)`);
    }
    if (path === m.file) throw new SceneEditError("import", `${m.file} can not import itself`);
    const key = lib ? `lib:${s.from}` : `path:${path}`;
    const g = groups.get(key) ?? { lib, spec: lib ? s.from : relativeSpec(m.file, path!), path, def: null, names: [] };
    groups.set(key, g);
    if (!lib && /\.scene\.m?js$/.test(path!)) {
      if (g.def && g.def !== s.name) throw new SceneEditError("import", `${s.from} is imported once, as ${g.def}`);
      g.def = s.name;
    } else if (!g.names.includes(s.name)) g.names.push(s.name);
  }
  const edits: Edit[] = [];
  const lines: string[] = [];
  for (const g of groups.values()) {
    const mine = m.outline.imports.map((im, k) => ({ im, d: decls[k] })).filter(({ im }) => (g.lib ? im.from === g.spec : im.path === g.path));
    let def = g.def;
    if (def !== null) {
      const has = mine.find(({ im }) => im.default !== null);
      if (has && has.im.default !== def) throw new SceneEditError("import", `${g.path} is already imported as ${has.im.default}; use that name`);
      if (has) def = null;
      else if (m.bindings.has(def)) throw new SceneEditError("import", `the name ${def} is already used in ${m.file}`);
    }
    const names = g.names.filter((name) => {
      if (mine.some(({ im }) => im.names.some((x) => x.imported === name && x.local === name))) return false;
      if (m.bindings.has(name)) throw new SceneEditError("import", `the name ${name} is already used in ${m.file}`);
      return true;
    });
    if (def !== null) {
      const into = mine.find(({ im, d }) => im.default === null && d.specifiers.length > 0);
      if (into) {
        edits.push({ start: into.d.start + "import".length, end: into.d.start + "import".length, text: ` ${def},` });
        def = null;
      }
    }
    if (names.length) {
      const braces = mine.find(({ d }) => d.specifiers.some((sp: N) => sp.type === "ImportSpecifier"));
      const onlyDefault = mine.find(({ d }) => d.specifiers.length === 1 && d.specifiers[0].type === "ImportDefaultSpecifier");
      if (braces) {
        const lastSpec = (braces.d.specifiers as N[]).filter((sp) => sp.type === "ImportSpecifier").pop()!;
        edits.push({ start: lastSpec.end, end: lastSpec.end, text: `, ${names.join(", ")}` });
        names.length = 0;
      } else if (onlyDefault && def === null) {
        const sp = onlyDefault.d.specifiers[0];
        edits.push({ start: sp.end, end: sp.end, text: `, { ${names.join(", ")} }` });
        names.length = 0;
      }
    }
    if (def === null && !names.length) continue;
    const what = [def, names.length ? `{ ${names.join(", ")} }` : null].filter(Boolean).join(", ");
    lines.push(`import ${what} from ${quoteString(g.spec, quote)}`);
  }
  if (lines.length) {
    const last = decls[decls.length - 1];
    const semi = !last || text.slice(last.start, last.end).endsWith(";") ? ";" : "";
    const block = lines.map((l) => l + semi);
    if (last) edits.push({ start: last.end, end: last.end, text: block.map((l) => nl + l).join("") });
    else edits.push({ start: 0, end: 0, text: block.map((l) => l + nl).join("") });
  }
  return edits;
}

function lastProp(m: Model, id: string, key: string): { obj: N; index: number } | null {
  const obj = m.nodes.get(id)!.arguments[1] as N | undefined;
  if (!obj || obj.type !== "ObjectExpression") return null;
  const props = obj.properties as N[];
  for (let i = props.length - 1; i >= 0; i--) if (propKey(props[i]) === key) return { obj, index: i };
  return null;
}

function opSet(m: Model, id: string, key: string, value: unknown): Step {
  const c = editable(m, id);
  if (typeof key !== "string" || !key) throw new SceneEditError("bad-op", "set needs a key");
  let v: string;
  try {
    v = formatValue(value, m.quote);
  } catch (e) {
    throw new SceneEditError("bad-value", `${key}: ${(e as Error).message}`);
  }
  const k = formatKey(key, m.quote);
  let edits: Edit[];
  const found = lastProp(m, id, key);
  if (c.props.kind === "none") edits = [{ start: c.props.start, end: c.props.start, text: `, { ${k}: ${v} }` }];
  else if (found) {
    const p = found.obj.properties[found.index] as N;
    if (!p.shorthand && !p.method && p.kind === "init") {
      if (m.text.slice(p.value.start, p.value.end) === v) return { m, map: same, id, changed: false };
      edits = [{ start: p.value.start, end: p.value.end, text: v }];
    } else edits = [{ start: p.start, end: p.end, text: `${k}: ${v}` }];
  } else {
    const obj = m.nodes.get(id)!.arguments[1] as N;
    const list = listOf(obj);
    edits = insertInList(m, list, list.elems.length, () => `${k}: ${v}`, "object");
  }
  const r = commit(m, edits);
  return { m: r.m, map: r.map, id: r.map(id), changed: true };
}

function opUnset(m: Model, id: string, key: string): Step {
  editable(m, id);
  let cur = m;
  let map = same;
  let cid = id;
  let changed = false;
  for (let found = lastProp(cur, cid, key); found; found = lastProp(cur, cid, key)) {
    const r = commit(cur, removeFromList(cur, listOf(found.obj), found.index, false));
    map = compose(map, r.map);
    cid = r.map(cid)!;
    cur = r.m;
    changed = true;
  }
  return { m: cur, map, id: cid, changed };
}

function opAdd(m: Model, parentId: string, index: number | undefined, code: string, imports: ImportSpec[] = []): Step {
  const parent = editable(m, parentId);
  childrenList(parent);
  if (typeof code !== "string") throw new SceneEditError("bad-op", "add needs code");
  const expr = parseExpr(code.trim(), "code");
  if (expr.type !== "CallExpression") throw new SceneEditError("bad-op", "the code must be a node(…) call");
  const n = parent.children.items.length;
  const at = index ?? n;
  checkIndex(at, n);
  const specs = [...(Array.isArray(imports) ? imports : [])];
  if (expr.callee.type === "Identifier" && expr.callee.name === "node" && !m.bindings.has("node")) specs.push({ name: "node", from: "draum" });
  const edits = [...insertChild(m, parent, at, (ind) => indentLines(code.trim(), ind, m.nl)), ...importEdits(m, specs)];
  const r = commit(m, edits);
  const item = r.m.outline.calls[r.map(parentId)!].children.items[at];
  if (item?.kind !== "call") throw new SceneEditError("bad-op", "the code is not a node(…) call this file knows (node is imported from draum)");
  checkBound(r.m, item.id);
  return { m: r.m, map: r.map, id: item.id, changed: true };
}

function opRemove(m: Model, id: string): Step {
  const c = editable(m, id);
  if (c.parent === null) throw new SceneEditError("bad-op", "the root can not be removed");
  const { list, index } = slot(m, c);
  const r = commit(m, removeFromList(m, list, index, false));
  return { m: r.m, map: r.map, id: null, changed: true };
}

function opMove(m: Model, id: string, parentId: string, index: number): Step {
  const c = editable(m, id);
  if (c.parent === null) throw new SceneEditError("bad-op", "the root can not be moved");
  const parent = editable(m, parentId);
  childrenList(parent);
  for (let a: string | null = parentId; a; a = m.outline.calls[a].parent) {
    if (a === id) throw new SceneEditError("bad-op", "a node can not move into itself or its children");
  }
  const src = slot(m, c);
  const sameParent = c.parent === parentId;
  checkIndex(index, parent.children.items.length - (sameParent ? 1 : 0));
  if (sameParent && index === src.index) return { m, map: same, id, changed: false };
  const from = indentAt(m.text, c.start);
  const j = sameParent && index >= src.index ? index + 1 : index;
  const edits = [...removeFromList(m, src.list, src.index, true), ...insertChild(m, parent, j, (to) => reindent(m, c.start, c.end, from, to))];
  const r = commit(m, edits, {
    start: c.start,
    end: c.end,
    find: (m2, map) => {
      const np = map(parentId);
      const it = np ? m2.outline.calls[np]?.children.items[index] : undefined;
      return it?.kind === "call" ? it : null;
    },
  });
  return { m: r.m, map: r.map, id: r.map(id), changed: true };
}

function opDuplicate(m: Model, id: string, name: string | undefined): Step {
  const c = editable(m, id);
  if (c.parent === null) throw new SceneEditError("bad-op", "the root can not be duplicated");
  const { list, index } = slot(m, c);
  const from = indentAt(m.text, c.start);
  const r = commit(m, insertInList(m, list, index + 1, (to) => reindent(m, c.start, c.end, from, to), "array"));
  const item = r.m.outline.calls[r.map(c.parent)!].children.items[index + 1] as Extract<ChildItem, { kind: "call" }>;
  if (name === undefined) return { m: r.m, map: r.map, id: item.id, changed: true };
  const s = opSet(r.m, item.id, "name", name);
  return { m: s.m, map: compose(r.map, s.map), id: s.id, changed: true };
}

function opSetType(m: Model, id: string, type: string, imp?: ImportSpec): Step {
  const c = editable(m, id);
  if (typeof type !== "string") throw new SceneEditError("bad-op", "setType needs a type");
  const t = type.trim();
  const e = parseExpr(t, "type");
  checkType(e, t);
  const edits = [{ start: c.type.start, end: c.type.end, text: t.slice(e.start, e.end) }, ...importEdits(m, imp ? [imp] : [])];
  const r = commit(m, edits);
  const nid = r.map(id)!;
  checkBound(r.m, nid);
  return { m: r.m, map: r.map, id: nid, changed: r.m.text !== m.text };
}

function runOp(m: Model, op: SceneOp, cur: (id: unknown) => string): Step {
  switch (op?.op) {
    case "set":
      return opSet(m, cur(op.id), op.key, op.value);
    case "unset":
      return opUnset(m, cur(op.id), op.key);
    case "add":
      return opAdd(m, cur(op.parent), op.index, op.code, op.imports);
    case "remove":
      return opRemove(m, cur(op.id));
    case "move":
      return opMove(m, cur(op.id), cur(op.parent), op.index);
    case "duplicate":
      return opDuplicate(m, cur(op.id), op.name);
    case "setType":
      return opSetType(m, cur(op.id), op.type, op.import);
    default:
      throw new SceneEditError("bad-op", `unknown op ${JSON.stringify((op as { op?: unknown })?.op)}`);
  }
}

/**
 * Applies ops in order; each sees the result of the previous. Ids in the ops are the outline ids of `text`: a call is
 * followed through earlier ops of the list even when its line moves. Throws SceneEditError (the text is not changed).
 */
export function applyOps(text: string, file: string, ops: SceneOp[]): EditResult {
  let m: Model;
  try {
    m = build(text, file);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    const err = parseError(e);
    throw new SceneEditError("parse", `${file} does not parse (${err.line}:${err.column}: ${err.message})`);
  }
  const tracked = new Map<string, string | null>(Object.keys(m.outline.calls).map((id) => [id, id]));
  const changed: boolean[] = [];
  ops.forEach((op, index) => {
    const cur = (id: unknown): string => {
      if (typeof id !== "string" || !tracked.has(id) || id.startsWith("#")) throw new SceneEditError("not-found", `no node(…) call at ${String(id)} in ${file}`);
      const now = tracked.get(id);
      if (!now) throw new SceneEditError("not-found", `${id} was removed by an earlier op`);
      return now;
    };
    let step: Step;
    try {
      step = runOp(m, op, cur);
    } catch (e) {
      if (e instanceof SceneEditError) {
        e.op = op;
        e.index = index;
        throw e;
      }
      throw new SceneEditError("bad-op", (e as Error).message, op, index);
    }
    for (const [k, v] of tracked) tracked.set(k, v === null ? null : step.map(v));
    tracked.set(`#${index}`, step.id);
    changed.push(step.changed);
    m = step.m;
  });
  const ids: Record<string, string | null> = {};
  for (const [k, v] of tracked) if (!k.startsWith("#")) ids[k] = v;
  return { text: m.text, results: ops.map((op, i) => ({ op: op.op, id: tracked.get(`#${i}`) ?? null, changed: changed[i] })), ids };
}
