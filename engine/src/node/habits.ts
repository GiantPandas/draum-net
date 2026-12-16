import * as acorn from "acorn";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import * as THREE from "three";
import type { SoundTable } from "../engine/audio.js";
import type { InputMap } from "../engine/input.js";
import { Node3D } from "../engine/node.js";
import { reservedFieldNames } from "../engine/reserved.js";
import type { SourceProblem } from "./check.js";

/**
 * The habit lint: browser and plain three.js code the engine's harness cannot absorb, found with nothing run. Every
 * rule has one fixed message, but for unknown-action, unknown-sound and reserved-field, whose message names the site's
 * action, sound or field. Errors make check fail and stop the build; warnings and info are only listed. A site is
 * silenced by `// habit-ok: <rule>` on its line or the line above (`<!-- habit-ok: <rule> -->` in ui.html).
 */

export interface Habit extends Omit<SourceProblem, "level"> {
  rule: string;
  level: "error" | "warning" | "info";
  /** On a `+N more like this in <file>` habit only: N, the sites it stands for. */
  count?: number;
}

export const HABIT_RULES = {
  "busy-wait": { level: "error", message: "this loop waits on the clock, but game time moves only between ticks, so it never ends. Wait with this.after(seconds, fn), setTimeout or a Timer node" },
  "string-timer": { level: "error", message: "setTimeout with a string of code is not supported. Pass a function" },
  "playtest-await": { level: "error", message: "t.wait(...) returns a promise: without await the test goes on before the ticks run. Write await t.wait(...)" },
  "second-renderer": {
    level: "warning",
    message: "the engine already draws the tree on its own canvas; a second renderer is missing from see and playtest shots and draws over the game in the studio. Put objects in a node with this.add(object)",
  },
  "animation-loop": { level: "warning", message: "the engine runs the loop. Move the per-frame code into process(dt)" },
  "own-scene": { level: "warning", message: "the tree has one scene (this.tree.scene) and draws only that. Add objects to a node with this.add(object)" },
  "append-canvas": { level: "warning", message: "a canvas added to the page is not in see or playtest shots. Draw with nodes, or use ui.html for 2D" },
  "raw-image": {
    level: "warning",
    message: "an <img> loads on real time, so the tick it arrives on changes from run to run. Use await new THREE.TextureLoader().loadAsync(url), or set img.src and then await img.decode()",
  },
  xhr: { level: "warning", message: "XMLHttpRequest loads on real time and is not tracked. Use fetch(url)" },
  "dynamic-import": { level: "warning", message: "a module imported during the run arrives on real time. Import it at the top of the file" },
  worker: { level: "warning", message: "a worker answers on real time, so its result lands on a different tick in each run. Use plain .glb files or skap assets" },
  websocket: { level: "warning", message: "messages arrive on real time and are not recorded, so runs that use them do not replay. Fine for live multiplayer; keep the game's rules testable without it" },
  "remote-url": { level: "warning", message: "headless runs reach only the game folder, so this load fails in run, see, check and playtest. Copy the file into the game folder" },
  gamepad: { level: "warning", message: "raw gamepads are not recorded, so playtests and replays see no pad. Bind pad buttons and sticks to actions in game.js (pad:a, pad:lx+) and read Input" },
  "crypto-random": { level: "warning", message: "crypto numbers differ on every run. Use Math.random() or this.tree.random, which are seeded" },
  indexeddb: { level: "warning", message: "IndexedDB keeps data between runs and tests, so runs stop repeating. Use localStorage, which each run and test starts empty" },
  "touch-listener": { level: "warning", message: "touch events are not recorded. Listen to pointerdown, pointermove and pointerup, which are" },
  "pointer-innerwidth": {
    level: "warning",
    message: "the game view is scaled and centred in the window, so clientX / innerWidth is off by the margins in the studio. Use const r = this.tree.canvas.getBoundingClientRect(); x = (e.clientX - r.left) / r.width",
  },
  "async-hook": { level: "warning", message: "ticks do not wait for it: code after its first await runs between ticks. Keep it synchronous and start loads in ready()" },
  "ui-text-input": { level: "warning", message: "typing into the HUD is not recorded, so replays and playtests cannot repeat it. Use actions for game input" },
  // game.js names and node members; each site's message names its action, sound or field
  "unknown-action": { level: "warning", message: "game.js input has no action of this name, so it reads 0 and is never pressed. Use a name from game.js input or add it there" },
  "unknown-sound": { level: "warning", message: "game.js sounds has no sound of this name, so nothing plays. Use a name from game.js sounds or add it there" },
  "reserved-field": { level: "error", message: "a script field named like an Object3D or Node3D member replaces what the engine and three.js keep there, and the node breaks. Rename the field" },
  // what keeps module state is what stays in the page; the studio's Restart reloads the game's frame
  "module-state": {
    level: "info",
    message:
      "module state lasts as long as the page: reloadCurrentScene, changeScene and t.start() keep it. Each run, playtest test and replay, and the studio's Restart, start a fresh page. Keep game state on a node or an autoload",
  },
} as const satisfies Record<string, { level: Habit["level"]; message: string }>;

export type HabitRule = keyof typeof HABIT_RULES;

/** Sites of one rule shown per file; the rest become one `+N more like this in <file>` line. */
const CAP = 3;

type Kind = "game" | "test" | "html";

/** What the lint reads a file as: scripts and scenes, playtests (and their helpers), the HUD, or nothing. */
function kindOf(file: string): Kind | null {
  if (file === "ui.html") return "html";
  if (!/\.m?js$/.test(file) || /\.(asset|shader)\.m?js$/.test(file)) return null;
  return /\.test\.m?js$/.test(file) || file.startsWith("playtests/") ? "test" : "game";
}

interface Site {
  rule: HabitRule;
  line: number;
  column: number;
  /** The site's own message, for the rules that name what they found. */
  message?: string;
}

/** A file's stamp: a cached result holds while every file it read keeps its stamp. */
type Stamp = { mtimeMs: number; size: number };
const stampOf = (abs: string): Stamp | null => {
  const st = statSync(abs, { throwIfNoEntry: false });
  return st ? { mtimeMs: st.mtimeMs, size: st.size } : null;
};
const sameStamp = (a: Stamp | null, b: Stamp | null) => a?.mtimeMs === b?.mtimeMs && a?.size === b?.size;

const cache = new Map<string, { names: string; stamps: Map<string, Stamp | null>; habits: Habit[] }>();

/**
 * Every habit site of the game's files (game-relative paths; ui.html included when listed), with no cap, by file and
 * then line. `inputMap` and `sounds` are game.js's input and sounds, for the rules about their names: `{}` when game.js
 * has none, null when they are not literals (those rules are then off). Results are cached per file by mtime and size,
 * and by those of the game files its classes extend.
 */
export function habitSites(root: string, files: string[], inputMap: InputMap | null, sounds: SoundTable | null = null): Habit[] {
  const names: GameNames = { actions: inputMap && Object.keys(inputMap), sounds: sounds && Object.keys(sounds) };
  const key = JSON.stringify(names);
  const out: Habit[] = [];
  for (const file of files) {
    const kind = kindOf(file);
    if (!kind) continue;
    const abs = path.join(root, file);
    let hit = cache.get(abs);
    if (!hit || hit.names !== key || [...hit.stamps].some(([f, s]) => !sameStamp(stampOf(f), s))) {
      const stamps = new Map([[abs, stampOf(abs)]]);
      const text = readFileSync(abs, "utf8");
      const sites = kind === "html" ? htmlSites(text) : jsSites(text, kind, { ...names, root, file, stamps });
      hit = { names: key, stamps, habits: habitsOf(file, unsilenced(sites, text)) };
      cache.set(abs, hit);
    }
    out.push(...hit.habits.map((h) => ({ ...h })));
  }
  return out;
}

/** The habits as check lists them: habitSites, with at most 3 sites per rule per file, then one `+N more` habit. */
export function lintHabits(root: string, files: string[], inputMap: InputMap | null, sounds: SoundTable | null = null): Habit[] {
  return capHabits(habitSites(root, files, inputMap, sounds));
}

// ---- silencer and caps ---------------------------------------------------------------------------------------------------

const SILENCER = /(?:\/\/|<!--)\s*habit-ok:\s*([\w-]+)/g;

function unsilenced(sites: Site[], text: string): Site[] {
  const lines = text.split("\n");
  const ok = (line: number) => [...(lines[line - 1] ?? "").matchAll(SILENCER)].map((m) => m[1]);
  return sites.filter((s) => !ok(s.line).includes(s.rule) && !ok(s.line - 1).includes(s.rule));
}

/** The sites of one file as habits, by line. */
function habitsOf(file: string, sites: Site[]): Habit[] {
  return [...sites]
    .sort((a, b) => a.line - b.line || a.column - b.column)
    .map((s) => ({ rule: s.rule, level: HABIT_RULES[s.rule].level, file, line: s.line, column: s.column, message: s.message ?? HABIT_RULES[s.rule].message }));
}

/**
 * At most 3 sites per rule per file (the same objects), then one `+N more like this in <file>` habit per rule, with no
 * line, after the file's sites. `count` is the number of sites that line stands for.
 */
export function capHabits(habits: Habit[]): Habit[] {
  const out: Habit[] = [];
  const files = new Map<string, Habit[]>();
  for (const h of habits) {
    if (!files.has(h.file)) files.set(h.file, []);
    files.get(h.file)!.push(h);
  }
  for (const [file, list] of files) {
    // the first site of each rule, and how many it has
    const seen = new Map<string, { first: Habit; n: number }>();
    for (const h of list) {
      const s = seen.get(h.rule) ?? { first: h, n: 0 };
      seen.set(h.rule, s);
      if (++s.n <= CAP) out.push(h);
    }
    for (const { first, n } of seen.values()) {
      if (n > CAP) out.push({ rule: first.rule, level: first.level, file, message: `+${n - CAP} more like this in ${file}`, count: n - CAP });
    }
  }
  return out;
}

// ---- ui.html ---------------------------------------------------------------------------------------------------------------

const TEXT_TYPES = new Set(["text", "number", "search", "email", "password"]);

/** `<input>` that takes typing, `<textarea>` and contenteditable elements, outside comments. */
function htmlSites(text: string): Site[] {
  // comments blanked out, newlines kept, so indexes still give line and column
  const code = text.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, " "));
  const sites: Site[] = [];
  for (const m of code.matchAll(/<([a-zA-Z][\w-]*)([^>]*)>/g)) {
    const tag = m[1].toLowerCase();
    const attrs = m[2];
    const type = /\stype\s*=\s*["']?([\w-]+)/i.exec(attrs)?.[1].toLowerCase();
    const editable = /\scontenteditable(?:\s*=\s*["']?([\w-]*))?/i.exec(attrs);
    const typing = (tag === "input" && (!type || TEXT_TYPES.has(type))) || tag === "textarea" || (!!editable && editable[1]?.toLowerCase() !== "false");
    if (!typing) continue;
    const before = code.slice(0, m.index).split("\n");
    sites.push({ rule: "ui-text-input", line: before.length, column: before.at(-1)!.length + 1 });
  }
  return sites;
}

// ---- scripts -----------------------------------------------------------------------------------------------------------------

type N = acorn.Node & Record<string, any>;

interface Scope {
  kind: "module" | "method" | "function";
  /** The class method's or field's name. */
  name?: string;
  /** Names declared in this function: parameters and every declaration in its body, blocks included. */
  names: Set<string>;
  /** Variables of this scope that hold a canvas or an <img> made with document.createElement or new Image. */
  canvases: Set<string>;
  images: Set<string>;
}

const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const HOOKS = new Set(["process", "physicsProcess", "exitTree"]);
/** The TestContext methods that return a promise (test.ts); key, click, pointer, wheel and the rest return nothing. */
const TEST_CALLS = new Set(["wait", "ticks", "until", "start", "shot"]);
const TOUCH = new Set(["touchstart", "touchmove", "touchend", "touchcancel"]);
const GLOBALS = new Set(["window", "globalThis", "self"]);
const REMOTE = /^https?:\/\//i;

const at = (n: N) => ({ line: n.loc!.start.line, column: n.loc!.start.column + 1 });
const nameOf = (n: N | null | undefined): string | undefined => (n?.type === "Identifier" ? n.name : n?.type === "Literal" ? String(n.value) : undefined);
/** The property name of a non-computed member expression. */
const prop = (n: N | null | undefined): string | undefined => (n?.type === "MemberExpression" && !n.computed ? n.property.name : undefined);
/** `name` itself, or a member of window, globalThis or self with that name. */
const isGlobal = (n: N, name: string) => (n.type === "Identifier" && n.name === name) || (prop(n) === name && n.object.type === "Identifier" && GLOBALS.has(n.object.name));
/** `name` itself, or any `x.name`. */
const isNamed = (n: N, name: string) => (n.type === "Identifier" && n.name === name) || prop(n) === name;
const isString = (n: N | undefined) => !!n && ((n.type === "Literal" && typeof n.value === "string") || n.type === "TemplateLiteral");
const stringValue = (n: N | undefined) => (n?.type === "Literal" && typeof n.value === "string" ? n.value : n?.type === "TemplateLiteral" ? n.quasis[0].value.cooked : undefined);
const isRemote = (n: N | undefined) => REMOTE.test(stringValue(n) ?? "");
/** A variable or a this.x / a.b.c path, as a key; null for anything else. */
function keyOf(n: N): string | null {
  if (n.type === "Identifier") return n.name;
  if (n.type === "ThisExpression") return "this";
  if (n.type === "MemberExpression" && !n.computed) {
    const o = keyOf(n.object);
    return o === null ? null : `${o}.${n.property.name}`;
  }
  return null;
}

/** Calls `document.createElement('<tag>')`. */
const createsElement = (n: N | null | undefined, tag: string) =>
  n?.type === "CallExpression" && prop(n.callee) === "createElement" && n.callee.object.type === "Identifier" && n.callee.object.name === "document" && stringValue(n.arguments[0])?.toLowerCase() === tag;
const makesImage = (n: N | null | undefined) => createsElement(n, "img") || (n?.type === "NewExpression" && n.callee.type === "Identifier" && n.callee.name === "Image");

/** The identifiers a pattern binds or assigns. */
function patternNames(p: N | null | undefined, out: string[] = []): string[] {
  if (!p) return out;
  if (p.type === "Identifier") out.push(p.name);
  else if (p.type === "ObjectPattern") for (const q of p.properties) patternNames(q.type === "RestElement" ? q.argument : q.value, out);
  else if (p.type === "ArrayPattern") for (const q of p.elements) patternNames(q, out);
  else if (p.type === "AssignmentPattern") patternNames(p.left, out);
  else if (p.type === "RestElement") patternNames(p.argument, out);
  return out;
}

/** Every name a function declares: parameters, and declarations in its body outside nested functions. */
function declaredIn(fn: N): Set<string> {
  const names = new Set<string>(fn.params.flatMap((p: N) => patternNames(p)));
  const walk = (n: N) => {
    if (n.type === "VariableDeclaration") for (const d of n.declarations) patternNames(d.id).forEach((x) => names.add(x));
    if ((n.type === "FunctionDeclaration" || n.type === "ClassDeclaration") && n.id) names.add(n.id.name);
    if (n.type === "CatchClause") patternNames(n.param).forEach((x) => names.add(x));
    if (FUNCTIONS.has(n.type)) return;
    for (const c of children(n)) walk(c);
  };
  if (fn.body.type === "BlockStatement") for (const s of fn.body.body) walk(s);
  return names;
}

function children(n: N): N[] {
  const out: N[] = [];
  for (const k of Object.keys(n)) {
    if (k === "loc" || k === "start" || k === "end") continue;
    const v = n[k];
    if (Array.isArray(v)) for (const x of v) if (x && typeof x.type === "string") out.push(x);
    if (v && typeof v === "object" && typeof v.type === "string") out.push(v);
  }
  return out;
}

/** Whether the expression calls performance.now(), Date.now() or new Date() with no arguments. */
function readsClock(n: N): boolean {
  if (n.type === "CallExpression" && prop(n.callee) === "now") {
    const o = n.callee.object;
    if ((o.type === "Identifier" && (o.name === "performance" || o.name === "Date")) || prop(o) === "performance") return true;
  }
  // new Date(start) or new Date(y, m, d) is a fixed date, not the clock
  if (n.type === "NewExpression" && n.callee.type === "Identifier" && n.callee.name === "Date" && n.arguments.length === 0) return true;
  return children(n).some(readsClock);
}

const LOOPS = new Set(["WhileStatement", "DoWhileStatement", "ForStatement", "ForInStatement", "ForOfStatement"]);

/**
 * Whether a loop ends only when the clock moves: its test reads the clock, every part of an `&&` test does (a part that
 * reads no clock can end it, as in `queue.length && performance.now() - t0 < 4`), and its body has no break or return
 * of its own.
 */
function waitsOnClock(loop: N): boolean {
  const test = (n: N): boolean => (n.type === "LogicalExpression" && n.operator === "&&" ? test(n.left) && test(n.right) : readsClock(n));
  // `inner`: inside a nested loop or switch, whose unlabelled break leaves only that one
  const leaves = (n: N, inner: boolean): boolean => {
    if (FUNCTIONS.has(n.type)) return false;
    if (n.type === "ReturnStatement") return true;
    if (n.type === "BreakStatement") return !inner || n.label !== null;
    const nested = inner || LOOPS.has(n.type) || n.type === "SwitchStatement";
    return children(n).some((c) => leaves(c, nested));
  };
  return !!loop.test && test(loop.test) && !leaves(loop.body, false);
}

/** Whether the expression reads any of these names, as a variable or a property. */
const reads = (n: N, names: Set<string>): boolean => (n.type === "Identifier" && names.has(n.name)) || (!!prop(n) && names.has(prop(n)!)) || children(n).some((c) => reads(c, names));
const CLIENT = new Set(["clientX", "clientY"]);
const INNER = new Set(["innerWidth", "innerHeight"]);

/** An identifier read as a variable (not a property name, a key or a declaration). */
function isReference(n: N, parent: N | null): boolean {
  if (!parent) return true;
  if (parent.type === "MemberExpression") return parent.object === n || parent.computed;
  if (parent.type === "Property" || parent.type === "PropertyDefinition" || parent.type === "MethodDefinition") return parent.value === n || parent.computed;
  if (parent.type === "VariableDeclarator") return parent.init === n;
  if (FUNCTIONS.has(parent.type) || parent.type === "ClassDeclaration" || parent.type === "ClassExpression") return parent.body === n || parent.superClass === n;
  return !["ImportSpecifier", "ImportDefaultSpecifier", "ImportNamespaceSpecifier", "ExportSpecifier", "LabeledStatement", "BreakStatement", "ContinueStatement"].includes(parent.type);
}

/**
 * Whether the promise of a call is dropped: its statement throws it away, a comma list discards it, it is passed to a
 * call without await, or it is kept in a variable that no later read keeps. `ancestors` are the call's enclosing nodes,
 * the nearest last. The value passes through `?:`, the right side of `&&`, `||` and `??`, and the last item of a comma
 * list. Awaited, returned, chained (`.then`), an arrow's body or an array item (`Promise.all([…])`) keep it.
 */
function dropsPromise(call: N, ancestors: N[]): boolean {
  let n = call;
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const p = ancestors[i];
    if ((p.type === "ConditionalExpression" && p.test !== n) || (p.type === "LogicalExpression" && p.right === n)) n = p;
    else if (p.type === "SequenceExpression") {
      if (p.expressions.at(-1) !== n) return true;
      n = p;
    } else {
      // `const p = t.wait(1)` or `p = t.wait(1)`: a later `await p` keeps it
      const kept = p.type === "VariableDeclarator" ? p.id : p.type === "AssignmentExpression" ? p.left : null;
      if (kept) return kept.type !== "Identifier" || !keptLater(kept.name, p.end, ancestors.slice(0, i).findLast((a) => FUNCTIONS.has(a.type)) ?? ancestors[0]);
      return p.type === "ExpressionStatement" || ((p.type === "CallExpression" || p.type === "NewExpression") && p.arguments.includes(n));
    }
  }
  return false;
}

/** Whether a read of variable `name` in `root`, from source offset `after` on, keeps the promise it holds (by dropsPromise). */
function keptLater(name: string, after: number, root: N): boolean {
  const chain: N[] = [];
  const walk = (n: N): boolean => {
    const parent = chain.at(-1) ?? null;
    if (n.type === "Identifier" && n.name === name && n.start >= after && isReference(n, parent) && !(parent?.type === "AssignmentExpression" && parent.left === n)) return !dropsPromise(n, chain);
    chain.push(n);
    const found = children(n).some(walk);
    chain.pop();
    return found;
  };
  return walk(root);
}

// ---- game.js names and node members ---------------------------------------------------------------------------------------

/** The names game.js gives actions and sounds; null when its table is not a literal. */
interface GameNames {
  actions: string[] | null;
  sounds: string[] | null;
}

/** What a script's lint reads beyond its own text. `stamps` collects the game files it reads, for the cache. */
interface GameContext extends GameNames {
  root: string;
  file: string;
  stamps: Map<string, Stamp | null>;
}

/** The Input queries that take action names (input.ts's Input and InputState). */
const INPUT_QUERIES = new Set(["isActionPressed", "isActionJustPressed", "isActionJustReleased", "getActionStrength", "getAxis", "getVector"]);
/** Recording names (key:KeyR, pointer:x, wheel:y, io), which are not actions. */
const PSEUDO_ACTION = /^(key|pointer|wheel):|^io$/;

/** A string literal, or a template literal with nothing in it: the name as written. */
const literalString = (n: N | undefined) =>
  n?.type === "Literal" && typeof n.value === "string" ? n.value : n?.type === "TemplateLiteral" && n.expressions.length === 0 ? n.quasis[0].value.cooked : undefined;

/** The names a value can be, with their nodes: a literal, or each branch of a `?:` (`flip ? 'jump' : 'duck'`). */
const literalNames = (n: N | undefined): { name: string; n: N }[] => {
  if (n?.type === "ConditionalExpression") return [...literalNames(n.consequent), ...literalNames(n.alternate)];
  const name = literalString(n);
  return name === undefined ? [] : [{ name, n: n! }];
};

/** `no action "jmup" in game.js input (actions: jump, left, right)`, as the runtime warning says it. */
const unknownName = (what: string, name: string, table: string, names: string[]) => `no ${what} "${name}" in game.js ${table} (${what}s: ${names.join(", ") || "none"})`;

/**
 * Script field names checked without running anything: Object3D's and Node3D's members, from the list the engine
 * checks at run time. No built-in type takes a prop named like one of them, so a props key in the list is a script
 * field too.
 */
const RESERVED = reservedFieldNames(Node3D);
const OBJECT3D = new THREE.Object3D();

/** `the Object3D id the engine and three.js use` */
function reservedOwner(key: string): string {
  return key in OBJECT3D ? `the Object3D ${key} the engine and three.js use` : `the Node3D ${key} the engine uses`;
}

/** `Coin's field "id" is the Object3D id the engine and three.js use; rename it (coinId)`. */
function reservedMessage(cls: string, key: string): string {
  const rename = cls[0].toLowerCase() + cls.slice(1) + key[0].toUpperCase() + key.slice(1);
  return `${cls}'s field "${key}" is ${reservedOwner(key)}; rename it (${rename})`;
}

/** A built-in type has no field to rename: `MeshInstance3D takes no prop "castShadow": it is the Object3D castShadow …`. */
function reservedPropMessage(type: string, key: string): string {
  return `${type} takes no prop "${key}": it is ${reservedOwner(key)}. Leave it out, or use a prop of ${type}'s`;
}

/** A module's imports, top-level classes and exports, by name. */
interface ModuleInfo {
  imports: Map<string, { from: string; name: string }>;
  /** Each class's `extends` expression (null for none). An anonymous default-exported class is `default`. */
  classes: Map<string, N | null>;
  /** Each export's local name, or the module and name it passes on. */
  exports: Map<string, { local: string } | { from: string; name: string }>;
}

function moduleInfo(ast: N): ModuleInfo {
  const info: ModuleInfo = { imports: new Map(), classes: new Map(), exports: new Map() };
  for (const s of ast.body as N[]) {
    if (s.type === "ImportDeclaration") {
      for (const sp of s.specifiers as N[]) {
        const name = sp.type === "ImportSpecifier" ? nameOf(sp.imported)! : sp.type === "ImportDefaultSpecifier" ? "default" : "*";
        info.imports.set(sp.local.name, { from: String(s.source.value), name });
      }
    }
    const d = s.type === "ExportNamedDeclaration" || s.type === "ExportDefaultDeclaration" ? s.declaration : s;
    if (d?.type === "ClassDeclaration") {
      const local = d.id?.name ?? "default";
      info.classes.set(local, d.superClass);
      if (s.type !== "ClassDeclaration") info.exports.set(s.type === "ExportDefaultDeclaration" ? "default" : local, { local });
    }
    if (s.type === "ExportDefaultDeclaration" && d.type === "Identifier") info.exports.set("default", { local: d.name });
    if (s.type === "ExportNamedDeclaration") {
      for (const sp of s.specifiers as N[]) info.exports.set(nameOf(sp.exported)!, s.source ? { from: String(s.source.value), name: nameOf(sp.local)! } : { local: nameOf(sp.local)! });
    }
  }
  return info;
}

/**
 * The node classes draum exports. Its other classes (Random, SpatialGrid, SceneTree, Engine) are no nodes: a class
 * that extends one may name its fields as it likes.
 */
export const NODE_TYPES: ReadonlySet<string> = new Set([
  "Node3D",
  "StaticBody3D",
  "RigidBody3D",
  "AnimatableBody3D",
  "CharacterBody3D",
  "Area3D",
  "CollisionShape3D",
  "CollisionObject3D",
  "RayCast3D",
  "Asset",
  "MultiMesh3D",
  "MeshInstance3D",
  "Camera3D",
  "DirectionalLight3D",
  "OmniLight3D",
  "SpotLight3D",
  "WorldEnvironment",
  "Timer",
  "ScreenEffect",
  "AudioStreamPlayer3D",
]);

/** The draum class a class is or extends, through the game's own files: a node script's built-in type. */
class NodeClasses {
  private modules = new Map<string, ModuleInfo | null>();
  constructor(private game: GameContext) {}

  /** Whether a class is a node script: it is, or extends, a node class draum exports. */
  isNode(file: string, mod: ModuleInfo, name: string): boolean {
    return NODE_TYPES.has(this.base(file, mod, name) ?? "");
  }

  /** The name draum exports the class under that `name` is or extends (`AudioStreamPlayer3D`), or undefined for none. */
  base(file: string, mod: ModuleInfo, name: string, seen = new Set<string>()): string | undefined {
    if (seen.has(`${file}#${name}`)) return undefined;
    seen.add(`${file}#${name}`);
    const imp = mod.imports.get(name);
    if (imp) return imp.from === "draum" ? imp.name : imp.from.startsWith(".") ? this.exported(path.posix.join(path.posix.dirname(file), imp.from), imp.name, seen) : undefined;
    const sup = mod.classes.get(name);
    return sup?.type === "Identifier" ? this.base(file, mod, sup.name, seen) : undefined;
  }

  /** The draum class that game file `file` exports as `name` is or extends. */
  private exported(file: string, name: string, seen: Set<string>): string | undefined {
    const mod = this.module(file);
    const e = mod?.exports.get(name);
    if (!mod || !e) return undefined;
    if ("local" in e) return this.base(file, mod, e.local, seen);
    return e.from === "draum" ? e.name : e.from.startsWith(".") ? this.exported(path.posix.join(path.posix.dirname(file), e.from), e.name, seen) : undefined;
  }

  private module(file: string): ModuleInfo | null {
    if (!this.modules.has(file)) {
      const abs = path.join(this.game.root, file);
      const stamp = stampOf(abs);
      this.game.stamps.set(abs, stamp);
      let mod: ModuleInfo | null = null;
      try {
        if (stamp) mod = moduleInfo(parse(readFileSync(abs, "utf8")));
      } catch {
        // checkGame reports the syntax error
      }
      this.modules.set(file, mod);
    }
    return this.modules.get(file)!;
  }
}

const parse = (text: string) => acorn.parse(text, { ecmaVersion: "latest", sourceType: "module", locations: true }) as N;

function jsSites(text: string, kind: "game" | "test", game: GameContext): Site[] {
  let ast: N;
  try {
    ast = parse(text);
  } catch {
    // checkGame reports the syntax error
    return [];
  }
  const sites: Site[] = [];
  const add = (rule: HabitRule, n: N, message?: string) => {
    if ((rule === "playtest-await") === (kind === "test")) sites.push({ rule, ...at(n), message });
  };
  const mod = moduleInfo(ast);
  const classes = new NodeClasses(game);
  /** Each name a value can be that game.js sounds does not have; with `none`, "" is no sound and is left alone. */
  const unknownSound = (a: N | undefined, none = false) => {
    for (const l of literalNames(a)) {
      if (!(none && l.name === "") && !game.sounds!.includes(l.name)) add("unknown-sound", l.n, unknownName("sound", l.name, "sounds", game.sounds!));
    }
  };
  /** An AudioStreamPlayer3D's stream: a sound name, or "" (its default) for none. */
  const unknownStream = (a: N | undefined) => {
    if (game.sounds) unknownSound(a, true);
  };
  /** Whether a type (a class name in this file) is AudioStreamPlayer3D or a script that extends it. */
  const isPlayer = (type: N | null | undefined) => type?.type === "Identifier" && classes.base(game.file, mod, type.name) === "AudioStreamPlayer3D";
  const scopes: Scope[] = [{ kind: "module", names: new Set(), canvases: new Set(), images: new Set() }];
  // `this.x` keys are shared by the class's methods; variables belong to their function
  const thisHeld = { canvases: new Set<string>(), images: new Set<string>() };
  const moduleLets = new Set<string>();
  for (const s of ast.body as N[]) {
    const d = s.type === "ExportNamedDeclaration" ? s.declaration : s;
    if (d?.type === "VariableDeclaration" && d.kind !== "const") for (const x of d.declarations) patternNames(x.id).forEach((v) => moduleLets.add(v));
  }

  const hold = (what: "canvases" | "images", key: string | null) => {
    if (key === null) return;
    if (key.startsWith("this.")) thisHeld[what].add(key);
    else scopes.at(-1)![what].add(key);
  };
  const holds = (what: "canvases" | "images", n: N) => {
    const key = keyOf(n);
    if (key === null) return false;
    if (key.startsWith("this.")) return thisHeld[what].has(key);
    return scopes.some((s) => s[what].has(key));
  };
  const inMethod = () => scopes.some((s) => s.kind === "method");
  /** A module-scope let or var, not shadowed by a function's own name. */
  const moduleVar = (name: string) => moduleLets.has(name) && !scopes.some((s) => s.kind !== "module" && s.names.has(name));
  const isCanvas = (n: N | undefined) => !!n && (prop(n) === "domElement" || holds("canvases", n));
  /** The nodes enclosing the one being checked, the nearest last. */
  const ancestors: N[] = [];
  /** The class whose instance `this` is where the node being checked is: in its methods and fields, arrow functions too. */
  const thisClass = (): N | undefined => {
    for (let i = ancestors.length - 1; i >= 0; i--) {
      const a = ancestors[i];
      if (a.type === "ClassDeclaration" || a.type === "ClassExpression") return a;
      if ((a.type === "FunctionDeclaration" || a.type === "FunctionExpression") && ancestors[i - 1]?.type !== "MethodDefinition") return undefined;
    }
    return undefined;
  };

  const check = (n: N, parent: N | null) => {
    switch (n.type) {
      case "WhileStatement":
      case "DoWhileStatement":
      case "ForStatement":
        if (waitsOnClock(n)) add("busy-wait", n);
        break;
      case "CallExpression": {
        const c = n.callee as N;
        const method = prop(c);
        if ((isGlobal(c, "setTimeout") || isGlobal(c, "setInterval")) && isString(n.arguments[0])) add("string-timer", n);
        if (kind === "test" && method && TEST_CALLS.has(method) && c.object.type === "Identifier" && c.object.name === "t" && dropsPromise(n, ancestors)) add("playtest-await", n);
        if (method === "setAnimationLoop") add("animation-loop", n);
        if (((method === "appendChild" || method === "insertBefore") && isCanvas(n.arguments[0])) || ((method === "append" || method === "prepend") && n.arguments.some(isCanvas))) add("append-canvas", n);
        const listen = isNamed(c, "addEventListener") ? stringValue(n.arguments[0]) : undefined;
        if (listen === "load" && method && holds("images", c.object)) add("raw-image", n);
        if (listen && TOUCH.has(listen)) add("touch-listener", n);
        if ((isGlobal(c, "fetch") || method === "load" || method === "loadAsync") && isRemote(n.arguments[0])) add("remote-url", n);
        if (method && INPUT_QUERIES.has(method) && game.actions) {
          for (const l of (n.arguments as N[]).flatMap(literalNames)) {
            if (!PSEUDO_ACTION.test(l.name) && !game.actions.includes(l.name)) add("unknown-action", l.n, unknownName("action", l.name, "input", game.actions));
          }
        }
        if ((method === "playSound" || (method === "play" && prop(c.object) === "audio")) && game.sounds) unknownSound(n.arguments[0]);
        if (c.type === "Identifier" && c.name === "node" && mod.imports.get("node")?.from === "draum" && n.arguments[1]?.type === "ObjectExpression") {
          const type = n.arguments[0] as N;
          const imp = type.type === "Identifier" ? mod.imports.get(type.name) : undefined;
          // a type draum exports takes its props only; a script's own fields are its to rename
          const builtin = imp?.from === "draum";
          for (const p of n.arguments[1].properties as N[]) {
            const key = p.type === "Property" && !p.computed ? nameOf(p.key) : undefined;
            if (key === undefined) continue;
            if (RESERVED.has(key)) add("reserved-field", p.key, builtin ? reservedPropMessage(imp.name, key) : reservedMessage(nameOf(type) ?? "the node", key));
            if (key === "stream" && isPlayer(type)) unknownStream(p.value);
          }
        }
        break;
      }
      case "ClassDeclaration":
      case "ClassExpression":
        if (n.superClass?.type === "Identifier" && classes.isNode(game.file, mod, n.superClass.name)) {
          const player = isPlayer(n.superClass);
          for (const m of n.body.body as N[]) {
            const key = m.type === "PropertyDefinition" && !m.static && !m.computed ? nameOf(m.key) : undefined;
            if (key !== undefined && RESERVED.has(key)) add("reserved-field", m.key, reservedMessage(n.id?.name ?? n.superClass.name, key));
            if (key === "stream" && player) unknownStream(m.value);
          }
        }
        break;
      case "NewExpression": {
        const c = n.callee as N;
        if (isNamed(c, "WebGLRenderer") || isNamed(c, "WebGPURenderer")) add("second-renderer", n);
        if (isNamed(c, "Scene")) add("own-scene", n);
        if (isNamed(c, "XMLHttpRequest")) add("xhr", n);
        if (isNamed(c, "Worker") || isNamed(c, "SharedWorker")) add("worker", n);
        if (isNamed(c, "WebSocket") || isNamed(c, "EventSource") || isNamed(c, "RTCPeerConnection")) add("websocket", n);
        if (isGlobal(c, "URL") && isRemote(n.arguments[0])) add("remote-url", n);
        break;
      }
      case "ImportExpression":
        if (scopes.length > 1) add("dynamic-import", n);
        break;
      case "ImportDeclaration":
        if (/(^|\/)(DRACOLoader|KTX2Loader)\.js$/.test(String(n.source.value)) || n.specifiers.some((s: N) => s.type === "ImportSpecifier" && ["DRACOLoader", "KTX2Loader"].includes(nameOf(s.imported)!))) add("worker", n);
        break;
      case "MemberExpression": {
        const p = prop(n);
        const o = n.object as N;
        if (p === "getGamepads" && isNamed(o, "navigator")) add("gamepad", n);
        if ((p === "getRandomValues" || p === "randomUUID") && isNamed(o, "crypto")) add("crypto-random", n);
        if (p === "indexedDB") add("indexeddb", n);
        break;
      }
      case "Identifier":
        if (n.name === "indexedDB" && isReference(n, parent)) add("indexeddb", n);
        break;
      case "BinaryExpression":
        if (n.operator === "/" && reads(n.left, CLIENT) && reads(n.right, INNER)) add("pointer-innerwidth", n);
        break;
      case "MethodDefinition":
        if (!n.static && n.kind === "method" && n.value.async && HOOKS.has(nameOf(n.key) ?? "")) add("async-hook", n);
        break;
      case "PropertyDefinition":
        // a hook written as a field: `process = async (dt) => {…}`
        if (!n.static && !n.computed && HOOKS.has(nameOf(n.key) ?? "") && n.value?.async) add("async-hook", n);
        // `canvas = document.createElement('canvas')` as an instance field is this.canvas in the methods
        if (!n.static && !n.computed && nameOf(n.key)) {
          if (createsElement(n.value, "canvas")) hold("canvases", `this.${nameOf(n.key)}`);
          if (makesImage(n.value)) hold("images", `this.${nameOf(n.key)}`);
        }
        break;
      case "VariableDeclarator":
        if (n.id.type === "Identifier") {
          if (createsElement(n.init, "canvas")) hold("canvases", n.id.name);
          if (makesImage(n.init)) hold("images", n.id.name);
        }
        break;
      case "AssignmentExpression": {
        const l = n.left as N;
        if (createsElement(n.right, "canvas")) hold("canvases", keyOf(l));
        if (makesImage(n.right)) hold("images", keyOf(l));
        if (prop(l) === "onload" && holds("images", l.object)) add("raw-image", n);
        if (prop(l) === "src" && isRemote(n.right)) add("remote-url", n);
        if (n.operator === "=" && prop(l) === "stream" && l.object.type === "ThisExpression" && isPlayer(thisClass()?.superClass)) unknownStream(n.right);
        if (inMethod() && patternNames(l).some(moduleVar)) add("module-state", n);
        break;
      }
      case "UpdateExpression":
        if (inMethod() && n.argument.type === "Identifier" && moduleVar(n.argument.name)) add("module-state", n);
        break;
    }
  };

  const visit = (n: N) => {
    const parent = ancestors.at(-1) ?? null;
    check(n, parent);
    ancestors.push(n);
    if (n.type === "PropertyDefinition" && !n.static && n.value) {
      // an instance field's initialiser runs for each new object, like a method
      if (n.computed) visit(n.key);
      scopes.push({ kind: "method", name: nameOf(n.key), names: new Set(), canvases: new Set(), images: new Set() });
      visit(n.value);
      scopes.pop();
    } else {
      const fn = FUNCTIONS.has(n.type);
      if (fn) {
        const method = parent?.type === "MethodDefinition";
        scopes.push({ kind: method ? "method" : "function", name: method ? nameOf(parent.key) : undefined, names: declaredIn(n), canvases: new Set(), images: new Set() });
      }
      for (const c of children(n)) visit(c);
      if (fn) scopes.pop();
    }
    ancestors.pop();
  };
  visit(ast);
  return sites;
}
