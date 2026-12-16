import * as acorn from "acorn";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { HEADER_KEYS, readShaderHeader, readShaderParams, SHADER_FILE, type ShaderHeader, type ShaderParamSpecs, type ShaderProblem } from "../engine/shader-format.js";
import type { SoundTable } from "../engine/audio.js";
import type { InputMap } from "../engine/input.js";
import { allowedImport, IMPORT_MAP } from "../shared/importmap.js";
import { inside, listFiles } from "./files.js";
import { capHabits, habitSites, type Habit } from "./habits.js";

/**
 * The static check of a game, with nothing run: every JS file parses, imports only the libraries the page provides
 * and files that exist in the game folder, and game.js has a header literal. Errors carry file and line, which the
 * browser's own "failed to import" message does not.
 */

export interface SourceProblem {
  level: "error" | "warning";
  file: string;
  line?: number;
  column?: number;
  message: string;
}

type Node = acorn.Node & Record<string, any>;

/** A plain literal's value (objects, arrays, strings, numbers, booleans, null, negative numbers), or undefined. */
export function literal(n: Node | null | undefined): unknown {
  if (!n) return undefined;
  switch (n.type) {
    case "Literal":
      return n.value;
    case "UnaryExpression":
      if (n.operator === "-" && n.argument.type === "Literal" && typeof n.argument.value === "number") return -n.argument.value;
      return undefined;
    case "ArrayExpression": {
      const out: unknown[] = [];
      for (const e of n.elements) {
        if (e === null) out.push(undefined);
        else {
          const v = literal(e);
          if (v === undefined && e.type !== "Identifier") return undefined;
          out.push(v);
        }
      }
      return out;
    }
    case "ObjectExpression": {
      const out: Record<string, unknown> = {};
      for (const p of n.properties) {
        if (p.type !== "Property" || p.computed || p.kind !== "init") return undefined;
        const key = p.key.type === "Identifier" ? p.key.name : p.key.value;
        const v = literal(p.value);
        if (v === undefined) return undefined;
        out[String(key)] = v;
      }
      return out;
    }
    case "TemplateLiteral":
      return n.expressions.length === 0 ? n.quasis[0].value.cooked : undefined;
    default:
      return undefined;
  }
}

export interface FileInfo {
  /**
   * `names` are what a static import or a re-export (`export { a as b } from …`) takes by name (`default` for a default
   * import), each where it is written.
   */
  imports: { spec: string; line: number; column: number; names: { name: string; line: number; column: number }[] }[];
  /** Exported names (`default` included), with what they give when the file says (a declaration or an initialiser). */
  exports: Map<string, Node | null>;
  /** Whether the file has `export * from …`, which can give names this file does not list. */
  star: boolean;
  hasDefault: boolean;
  /** What `export default …` gives (a function, a class, a name…); absent for `export { x as default }`. */
  defaultExport?: Node;
  /** Top-level functions, classes and variables (with their initialisers), to tell what a name refers to. */
  locals: Map<string, Node | null>;
}

export function parseFile(code: string): { info?: FileInfo; error?: { message: string; line?: number; column?: number } } {
  let ast: Node;
  try {
    ast = acorn.parse(code, { ecmaVersion: "latest", sourceType: "module", locations: true }) as Node;
  } catch (e) {
    const err = e as SyntaxError & { loc?: { line: number; column: number } };
    return { error: { message: err.message.replace(/\s*\(\d+:\d+\)$/, ""), line: err.loc?.line, column: err.loc ? err.loc.column + 1 : undefined } };
  }
  const imports: FileInfo["imports"] = [];
  const exports = new Map<string, Node | null>();
  const locals = new Map<string, Node | null>();
  let hasDefault = false;
  let star = false;
  let defaultExport: Node | undefined;
  const at = (n: Node) => ({ line: n.loc!.start.line, column: n.loc!.start.column + 1 });
  const name = (n: Node) => String(n.name ?? n.value);
  // `export { a as b }` gives what `a` is, which may be declared further down
  const listed: { local: string; exported: string }[] = [];
  for (const s of ast.body as Node[]) {
    if ((s.type === "ImportDeclaration" || s.type === "ExportAllDeclaration" || s.type === "ExportNamedDeclaration") && s.source) {
      // `export { a as b } from './x.js'` takes a from x.js by name, like an import
      const names =
        s.type === "ImportDeclaration"
          ? (s.specifiers as Node[]).filter((sp) => sp.type !== "ImportNamespaceSpecifier").map((sp) => ({ name: sp.type === "ImportDefaultSpecifier" ? "default" : name(sp.imported), ...at(sp) }))
          : s.type === "ExportNamedDeclaration"
            ? (s.specifiers as Node[]).map((sp) => ({ name: name(sp.local), ...at(sp) }))
            : [];
      imports.push({ spec: String(s.source.value), ...at(s), names });
    }
    const decl: Node | null = s.type === "ExportNamedDeclaration" ? s.declaration : s.type === "ExportDefaultDeclaration" ? null : s;
    if ((decl?.type === "FunctionDeclaration" || decl?.type === "ClassDeclaration") && decl.id) locals.set(decl.id.name, decl);
    if (decl?.type === "VariableDeclaration") for (const d of decl.declarations) if (d.id.type === "Identifier") locals.set(d.id.name, d.init);
    if (s.type === "ExportDefaultDeclaration") {
      hasDefault = true;
      defaultExport = s.declaration;
      exports.set("default", s.declaration);
    }
    if (s.type === "ExportNamedDeclaration" && s.declaration) {
      const d = s.declaration;
      if (d.type === "VariableDeclaration") for (const v of d.declarations) for (const id of boundNames(v.id)) exports.set(id, v.id.type === "Identifier" ? v.init : null);
      else exports.set(d.id.name, d);
    }
    if (s.type === "ExportNamedDeclaration" && !s.declaration) {
      for (const sp of s.specifiers) {
        if (name(sp.exported) === "default") hasDefault = true;
        if (s.source) exports.set(name(sp.exported), null);
        else listed.push({ local: name(sp.local), exported: name(sp.exported) });
      }
    }
    if (s.type === "ExportAllDeclaration") {
      if (s.exported) exports.set(name(s.exported), null);
      else star = true;
    }
  }
  for (const { local, exported } of listed) exports.set(exported, locals.get(local) ?? null);
  // dynamic imports with a string
  const walk = (n: unknown) => {
    if (!n || typeof n !== "object") return;
    const node = n as Node;
    if (node.type === "ImportExpression" && node.source?.type === "Literal" && typeof node.source.value === "string") {
      imports.push({ spec: node.source.value, ...at(node), names: [] });
    }
    for (const k of Object.keys(node)) {
      if (k === "loc" || k === "start" || k === "end") continue;
      const v = node[k];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object" && typeof (v as Node).type === "string") walk(v);
    }
  };
  walk(ast);
  return { info: { imports, exports, star, hasDefault, defaultExport, locals } };
}

/** The names a declaration's pattern binds (`const { a, b: [c] } = …` binds a and c). */
function boundNames(p: Node | null): string[] {
  if (!p) return [];
  switch (p.type) {
    case "Identifier":
      return [p.name];
    case "ObjectPattern":
      return (p.properties as Node[]).flatMap((q) => boundNames(q.type === "RestElement" ? q.argument : q.value));
    case "ArrayPattern":
      return (p.elements as (Node | null)[]).flatMap(boundNames);
    case "AssignmentPattern":
      return boundNames(p.left);
    case "RestElement":
      return boundNames(p.argument);
    default:
      return [];
  }
}

export interface GameCheck {
  /** What is wrong with the files: the check's errors and warnings, and every site of an error-level habit. */
  problems: SourceProblem[];
  /**
   * The habit lint of the game's scripts, playtests and ui.html as check lists it: at most 3 sites per rule per file,
   * then one `+N more like this in <file>` habit with `count` N. Every error site is in problems too.
   */
  habits: Habit[];
  /** Every habit site, past the cap too (the editor marks each one). */
  habitSites: Habit[];
  /** game.js's header literal, when it is one. */
  header?: Record<string, unknown>;
  files: string[];
}

/** Checks every JS file of the game (assets and playtests included), and lints the habits of its scripts and ui.html. */
export function checkGame(root: string): GameCheck {
  const problems: SourceProblem[] = [];
  const files = listFiles(root, /\.m?js$/);
  // every file first, so an import can be checked against what its file exports
  const parsed = new Map(files.map((f) => [f, parseFile(readFileSync(path.join(root, f), "utf8"))]));
  let header: Record<string, unknown> | undefined;
  let inputMap: InputMap | null = null;
  let sounds: SoundTable | null = null;
  if (!existsSync(path.join(root, "game.js"))) {
    problems.push({ level: "error", file: "game.js", message: "no game.js in the game folder (draum init makes a starter)" });
  }
  for (const file of files) {
    const { info, error } = parsed.get(file)!;
    if (!info) {
      problems.push({ level: "error", file, ...error! });
      continue;
    }
    for (const imp of info.imports) {
      if (imp.spec.startsWith(".") || imp.spec.startsWith("/")) {
        if (imp.spec.startsWith("/")) {
          problems.push({ level: "error", file, line: imp.line, column: imp.column, message: `import "${imp.spec}": import game files by relative path ("./x.js", "../scripts/x.js")` });
          continue;
        }
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), imp.spec));
        const abs = inside(root, target);
        if (!abs) problems.push({ level: "error", file, line: imp.line, column: imp.column, message: `import "${imp.spec}" leaves the game folder` });
        else if (!existsSync(abs) || !statSync(abs).isFile()) problems.push({ level: "error", file, line: imp.line, column: imp.column, message: `import "${imp.spec}": no such file (${target})` });
        else if (target.endsWith(".json")) {
          // a JSON module has only a default export
          for (const n of imp.names) {
            if (n.name !== "default") problems.push({ level: "error", file, line: n.line, column: n.column, message: `"${n.name}" is not exported by ${target} (it exports: default)` });
          }
        } else {
          // a game script's exports are known; `export *` passes on names it does not list, every one but default
          const t = parsed.get(target)?.info;
          if (t) {
            const names = [...t.exports.keys()];
            for (const n of imp.names) {
              if (t.exports.has(n.name) || (t.star && n.name !== "default")) continue;
              const has = t.star ? "export * passes on every name but default" : names.length ? `it exports: ${names.join(", ")}` : "it exports nothing";
              problems.push({ level: "error", file, line: n.line, column: n.column, message: `"${n.name}" is not exported by ${target} (${has})` });
            }
          }
        }
      } else if (!allowedImport(imp.spec)) {
        // idavoll was renamed draum and dvalin skap (2026-12-06): a game written before then gets the new name
        const renamed = imp.spec.replace(/^(idavoll|dvalin)(?=\/|$)/, (old) => (old === "idavoll" ? "draum" : "skap"));
        problems.push({
          level: "error",
          file,
          line: imp.line,
          column: imp.column,
          message:
            renamed !== imp.spec && allowedImport(renamed)
              ? `import "${imp.spec}": ${imp.spec.split("/")[0]} was renamed ${renamed.split("/")[0]}, so import "${renamed}"`
              : `import "${imp.spec}": a game can import draum, draum/test, three, three/addons/…, skap/runtime, skap/kit, three-bvh-csg, three-mesh-bvh, manifold-3d, @dimforge/rapier3d-compat, @three.ez/instanced-mesh, zzfx and its own files`,
        });
      }
    }
    if (file === "game.js") {
      const g = info.exports.get("game");
      if (!info.exports.has("game")) problems.push({ level: "error", file, message: "game.js needs `export const game = { format: 1, name, main }`" });
      else {
        const v = literal(g);
        if (v === undefined || typeof v !== "object") problems.push({ level: "error", file, line: g?.loc?.start.line, message: "game must be a plain literal (no variables or calls), so tools can read it without running the file" });
        else header = v as Record<string, unknown>;
      }
      // the engine reads a missing table as empty; one that is not a literal is not known without running game.js
      const table = (name: string) => {
        if (!info.exports.has(name)) return {};
        const v = literal(info.exports.get(name));
        return v && typeof v === "object" && !Array.isArray(v) ? v : null;
      };
      inputMap = table("input") as InputMap | null;
      sounds = table("sounds") as SoundTable | null;
    }
    if (/\.scene\.m?js$/.test(file) && !info.hasDefault) {
      problems.push({ level: "error", file, message: "a scene file needs `export default node(…)`" });
    }
  }
  const sites = habitSites(root, existsSync(path.join(root, "ui.html")) ? [...files, "ui.html"] : files, inputMap, sounds);
  // each site is an error of its own, so check and build count every one
  problems.push(...sites.filter((h): h is Habit & { level: "error" } => h.level === "error"));
  return { problems, habits: capHabits(sites), habitSites: sites, header, files };
}

// ---- load errors -----------------------------------------------------------------------------------------------------------

const LINK_ERROR = /The requested module '([^']+)' does not provide an export named '([^']+)'/;

/**
 * The game file, line and column of V8's link error "The requested module 'm' does not provide an export named 'x'",
 * which names no file. `m` is the module as an import wrote it, or its URL: /lib/… maps back to the names of
 * IMPORT_MAP and /g/<gen>/… to a game path. The answer is the first import of `x` from that module, at the name.
 */
export function explainLoadError(root: string, message: string): SourceProblem | null {
  const m = LINK_ERROR.exec(message);
  if (!m) return null;
  const [, mod, name] = m;
  const url = /^[a-z][\w+.-]*:\/\/[^/]+(\/.*)$/i.exec(mod)?.[1] ?? mod;
  const served = /^\/g\/[^/]+\/([^?#]+)/.exec(url)?.[1];
  const gameFile = served?.split("/").map(decodeURIComponent).join("/");
  const libNames = url.startsWith("/lib/") ? Object.entries(IMPORT_MAP).flatMap(([k, u]) => (k.endsWith("/") ? (url.startsWith(u) ? [k + url.slice(u.length)] : []) : u === url ? [k] : [])) : [];
  const infoOf = (file: string) => {
    const abs = inside(root, file);
    return abs && existsSync(abs) && statSync(abs).isFile() ? parseFile(readFileSync(abs, "utf8")).info : undefined;
  };
  for (const file of listFiles(root, /\.m?js$/)) {
    for (const imp of infoOf(file)?.imports ?? []) {
      const n = imp.names.find((x) => x.name === name);
      if (!n) continue;
      const target = imp.spec.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(file), imp.spec)) : null;
      if (imp.spec !== mod && !libNames.includes(imp.spec) && (target === null || target !== gameFile)) continue;
      // one relative path names different files from different folders: skip the files that have the name
      if (target !== null && infoOf(target)?.exports.has(name)) continue;
      return { level: "error", file, line: n.line, column: n.column, message: `"${name}" is not exported by ${target ?? imp.spec}` };
    }
  }
  return null;
}

// ---- shader files --------------------------------------------------------------------------------------------------------

/** A `*.shader.js` file as the static check reads it: its header and params literals, and what is wrong with them. */
export interface ShaderSourceCheck {
  /** False when the file does not parse (its one problem says where). */
  parsed: boolean;
  header: ShaderHeader | null;
  specs: ShaderParamSpecs;
  /** Problems with the line (and column) in the file they are about. */
  problems: ShaderProblem[];
}

export const shaderFiles = (root: string) => listFiles(root, SHADER_FILE);

const place = (n: Node | null | undefined): Pick<ShaderProblem, "line" | "column"> => (n?.loc ? { line: n.loc.start.line, column: n.loc.start.column + 1 } : {});

/** The property `key` of an object literal, or the object itself when it has none. */
function keyNode(obj: Node | null | undefined, key: string | undefined): Node | null | undefined {
  if (!key || obj?.type !== "ObjectExpression") return obj;
  const p = (obj.properties as Node[]).find((q) => q.type === "Property" && !q.computed && (q.key.name ?? q.key.value) === key);
  return p ?? obj;
}

/** What a default export clearly is when it is not a function, or null (a function, or a value only running it tells). */
function notAFunction(n: Node, locals: Map<string, Node | null>, seen = new Set<string>()): string | null {
  switch (n.type) {
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
      return null;
    case "ClassDeclaration":
    case "ClassExpression":
      return "a class";
    case "ObjectExpression":
      return "an object";
    case "ArrayExpression":
      return "an array";
    case "Literal":
      return n.value === null ? "null" : typeof n.value;
    case "TemplateLiteral":
      return "a string";
    case "NewExpression":
      return `a new ${n.callee.type === "Identifier" ? n.callee.name : n.callee.type === "MemberExpression" && !n.callee.computed ? `${n.callee.object.name ?? "…"}.${n.callee.property.name}` : "object"}(…)`;
    case "Identifier": {
      if (seen.has(n.name) || !locals.has(n.name)) return null;
      seen.add(n.name);
      const d = locals.get(n.name);
      return d ? notAFunction(d, locals, seen) : "undefined";
    }
    default:
      return null;
  }
}

/**
 * The static check of a shader file, with nothing run: the header is a plain literal with format 1, a kind (material
 * or screen) and a name; params, when there are any, is a literal of valid specs (defaults within min and max); the
 * default export is a function. The same messages as the engine's, each with the line it is about.
 */
export function checkShaderSource(code: string): ShaderSourceCheck {
  const parsed = parseFile(code);
  if (parsed.error) return { parsed: false, header: null, specs: {}, problems: [{ level: "error", ...parsed.error }] };
  const info = parsed.info!;
  const problems: ShaderProblem[] = [];
  let header: ShaderHeader | null = null;
  if (!info.exports.has("shader")) problems.push(...readShaderHeader(undefined).problems);
  else {
    const h = info.exports.get("shader");
    const v = literal(h);
    if (v === undefined) problems.push({ level: "error", message: "the shader header must be a plain literal (no variables or calls), so tools can read it without running the file", ...place(h) });
    else {
      const r = readShaderHeader(v);
      header = r.header;
      // at the key a problem is about, when the header has it
      const keyOf = (m: string) => m.match(/unknown key "([^"]+)"/)?.[1] ?? HEADER_KEYS.find((k) => new RegExp(`\\b${k}\\b`).test(m));
      problems.push(...r.problems.map((p) => ({ ...p, ...place(keyNode(h, keyOf(p.message))) })));
    }
  }
  let specs: ShaderParamSpecs = {};
  if (info.exports.has("params")) {
    const n = info.exports.get("params");
    const v = literal(n);
    if (v === undefined) problems.push({ level: "warning", message: "params is not a plain literal (no variables or calls), so the studio cannot show its controls without running the file", ...place(n) });
    else {
      const r = readShaderParams(v);
      specs = r.specs;
      problems.push(...r.problems.map((p) => ({ ...p, ...place(keyNode(n, p.message.match(/^param "([^"]+)"/)?.[1])) })));
    }
  }
  const returns = header?.kind === "screen" ? "a pass, { uniforms, vertexShader, fragmentShader }" : "a THREE.Material";
  if (!info.hasDefault) {
    problems.push({ level: "error", message: `a shader needs \`export default function (p, { time, base, texture, resolution }) { … }\` returning ${returns}` });
  } else if (info.defaultExport) {
    const what = notAFunction(info.defaultExport, info.locals);
    if (what) problems.push({ level: "error", message: `the default export must be a function (p, { time, base, texture, resolution }) returning ${returns}, got ${what}`, ...place(info.defaultExport) });
  }
  return { parsed: true, header, specs, problems };
}

/** checkShaderSource of a file of the game. */
export function checkShaderFile(root: string, file: string): ShaderSourceCheck {
  return checkShaderSource(readFileSync(path.join(root, file), "utf8"));
}
