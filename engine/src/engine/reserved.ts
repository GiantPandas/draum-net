import * as THREE from "three";
import { builtinOf, builtinProps, freshOf, isBuiltin, Node3D, NODE_PROPS } from "./node.js";
import { withNativeRandom } from "./random.js";
import { sitedError } from "./trace.js";

/**
 * Names a script must not give its own fields. A node is a three.js Object3D and an engine Node3D: a script field named
 * like one of their members (`id`, `type`, `children`, `parent`, `userData`, `tree`…) or like a member of the node's
 * built-in class replaces what three.js and the engine keep there, and the node breaks. The builtin props (`name`,
 * `position`, `visible`, `mass`…) are not in the list: a script sets them as fields or props. Nor are the hooks a
 * script overrides (`ready`, `physicsProcess`, `process`, `exitTree`): a method or a field that holds a function
 * (`process = (dt) => …`) both work.
 */

const names = new Map<Function, ReadonlySet<string>>();

/** Node3D's hooks, which a script overrides. */
const HOOKS = ["ready", "physicsProcess", "process", "exitTree"];

/** The members of a class's instances: the own properties of `sample` and every name on the prototypes above it. */
function members(sample: object): Set<string> {
  const out = new Set(Object.getOwnPropertyNames(sample));
  for (let p = Object.getPrototypeOf(sample); p && p !== Object.prototype; p = Object.getPrototypeOf(p)) for (const k of Object.getOwnPropertyNames(p)) out.add(k);
  out.delete("constructor");
  return out;
}

/**
 * The field names a script class extending `cls` (a node class: built in, or a script) must not declare: the members
 * of THREE.Object3D, of Node3D and of its built-in class, read from a new instance and the prototypes, without the
 * builtin props and the hooks. A props key named like one of these is an error too.
 */
export function reservedFieldNames(cls: Function): ReadonlySet<string> {
  const base = builtinOf(cls);
  let set = names.get(base);
  if (!set) {
    const all = members(freshOf(base));
    for (const k of [...NODE_PROPS, ...HOOKS]) all.delete(k);
    if (base !== Node3D) for (const k of builtinProps(base)) all.delete(k);
    set = all;
    names.set(base, set);
  }
  return set;
}

let object3D: Set<string> | null = null;
let node3D: Set<string> | null = null;

/** What a reserved name is, for messages: "is the Object3D id the engine and three.js use; rename it (coinId)". */
function reservedText(cls: Function, name: string): string {
  return `${reservedWhat(cls, name)}; rename it (${renamed(cls, name)})`;
}

/** "is the Object3D id the engine and three.js use". */
function reservedWhat(cls: Function, name: string): string {
  // a plain Object3D, made without using up the game's random numbers (three gives it a random uuid)
  object3D ??= members(withNativeRandom(() => new THREE.Object3D()));
  node3D ??= members(freshOf(Node3D));
  const owner = object3D.has(name) ? "Object3D" : node3D.has(name) ? "Node3D" : builtinOf(cls).name;
  const who = owner === "Object3D" ? "the engine and three.js use" : "the engine uses";
  return `is the ${owner} ${name} ${who}`;
}

/** A script class's name in messages. An anonymous class goes by the class it extends, as `draum check` names it. */
const classLabel = (cls: Function) => cls.name || Object.getPrototypeOf(cls).name;

/** A name for a script's field instead of a reserved one: coinId for Coin's id. */
function renamed(cls: Function, name: string): string {
  const bare = name.replace(/^_+/, "");
  const label = classLabel(cls);
  return `${label.charAt(0).toLowerCase()}${label.slice(1)}${bare.charAt(0).toUpperCase()}${bare.slice(1)}`;
}

/**
 * For a props key: what the name is when it is reserved for `cls`, or null. On a script class the key sets a field of
 * the script, so the text says to rename it. A built-in class has only its props, so the text lists them (`props`).
 */
export function reservedPropText(cls: Function, key: string, props: () => string): string | null {
  if (!reservedFieldNames(cls).has(key)) return null;
  return isBuiltin(cls) ? `${reservedWhat(cls, key)}, not a prop it takes (${props()})` : reservedText(cls, key);
}

// ---- class fields --------------------------------------------------------------------------------------------------

/** Each script class's reserved field: where it is (null when the stack does not say) and what is wrong; null for none. */
const problems = new WeakMap<Function, { at: string | null; text: string } | null>();

/**
 * The error for a script class (or a script class it extends) that declares a field with a reserved name, with the
 * field's file:line:column, or null. `stack` is the stack text of where its first instance was made: its frame of the
 * class gives where the class is in its file. Without one, `fallbackAt` (the node() call) says where. A class is
 * looked at once; each call gives a new error with the same text. The site starts the message, so the error's own
 * stack (the class or the `new` that made it) gives no second one.
 */
export function reservedFieldError(cls: Function, stack: string | undefined, fallbackAt: string | undefined): Error | null {
  let found = problems.get(cls);
  if (found === undefined) {
    found = null;
    const reserved = reservedFieldNames(cls);
    const base = builtinOf(cls);
    for (let c: Function = cls; c && c !== base; c = Object.getPrototypeOf(c)) {
      const src = Function.prototype.toString.call(c);
      const scan = scanClass(src);
      const field = scan.fields.find((f) => reserved.has(f.name));
      if (!field) continue;
      found = { at: fieldSite(c, src, scan, field.at, stack), text: `${classLabel(c)}'s field "${field.name}" ${reservedText(c, field.name)}` };
      break;
    }
    problems.set(cls, found);
  }
  if (!found) return null;
  const at = found.at ?? fallbackAt;
  return at ? sitedError(new Error(`${at}: ${found.text}`)) : new Error(found.text);
}

/**
 * Where a field is in its file, from the class's frame in the stack: `new Coin (…/g/3/scripts/coin.js:4:8)`, or
 * `new <anonymous> (…)` for a class with no name. A class without a constructor of its own has its frame at the `class`
 * keyword, where its source text starts; one with a constructor has it at the constructor's `super(` call.
 */
function fieldSite(cls: Function, src: string, scan: Scan, offset: number, stack: string | undefined): string | null {
  if (!stack) return null;
  const frame = stack.split("\n").find((l) => l.trim().startsWith(`at new ${cls.name || "<anonymous>"} (`));
  const m = frame?.match(/\/g\/\d+\/([^\s)]+?):(\d+):(\d+)\)\s*$/);
  if (!m) return null;
  const file = decodeURIComponent(m[1]);
  const anchor = scan.superAt ?? 0;
  const lineOf = (off: number) => src.slice(0, off).split("\n").length - 1;
  const [aLine, fLine] = [lineOf(anchor), lineOf(offset)];
  const line = Number(m[2]) - aLine + fLine;
  if (fLine === aLine) return `${file}:${line}:${Number(m[3]) + offset - anchor}`;
  if (fLine > 0) return `${file}:${line}:${offset - src.lastIndexOf("\n", offset - 1)}`;
  // on the class's first line, whose column the frame of a later line does not give
  return `${file}:${line}`;
}

// ---- a small scanner for class bodies ------------------------------------------------------------------------------

interface Token {
  t: string;
  /** Where it starts in the text. */
  s: number;
  /** A line break comes before it. */
  nl: boolean;
}

interface Scan {
  /** The instance fields the class declares, with where their names start in the text. */
  fields: { name: string; at: number }[];
  /** Where the constructor's `super(` call starts, when the class has a constructor. */
  superAt: number | null;
}

const IDENT = /[A-Za-z0-9_$#\u0080-￿]/;
/** Tokens after which a `/` divides: an operand ends there. */
const ENDS_OPERAND = /^([A-Za-z0-9_$#\u0080-￿'"`]|[)\]}])/;
const KEYWORDS_BEFORE_REGEX = new Set(["return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "instanceof", "yield", "await"]);

/** Splits JavaScript into tokens: names, numbers, strings, templates and regular expressions whole, other characters one each. */
function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  let nl = false;
  const n = src.length;
  const skipString = (q: string) => {
    i++;
    while (i < n && src[i] !== q) i += src[i] === "\\" ? 2 : 1;
    i++;
  };
  const skipTemplate = (): void => {
    i++;
    while (i < n && src[i] !== "`") {
      if (src[i] === "\\") i += 2;
      else if (src[i] === "$" && src[i + 1] === "{") {
        i += 2;
        skipCode("}");
      } else i++;
    }
    i++;
  };
  // code inside ${ }: to the closing brace, past strings, templates and nested braces
  const skipCode = (close: string) => {
    let depth = 0;
    while (i < n) {
      const c = src[i];
      if (c === "'" || c === '"') skipString(c);
      else if (c === "`") skipTemplate();
      else if (c === "{") {
        depth++;
        i++;
      } else if (c === close && depth === 0) {
        i++;
        return;
      } else {
        if (c === "}") depth--;
        i++;
      }
    }
  };
  while (i < n) {
    const c = src[i];
    if (c === "\n") {
      nl = true;
      i++;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r") {
      i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      if (src.slice(i, end < 0 ? n : end).includes("\n")) nl = true;
      i = end < 0 ? n : end + 2;
      continue;
    }
    const s = i;
    if (c === "'" || c === '"') skipString(c);
    else if (c === "`") skipTemplate();
    // after a `}` (a block's end, a function's) a `/` starts a regular expression: no code divides an object literal
    else if (c === "/" && (out[out.length - 1]?.t === "}" || !endsOperand(out, out.length - 1))) {
      // a regular expression: to the closing slash outside a character class, then its flags
      let cls = false;
      i++;
      while (i < n && src[i] !== "\n" && (cls || src[i] !== "/")) {
        if (src[i] === "\\") i++;
        else if (src[i] === "[") cls = true;
        else if (src[i] === "]") cls = false;
        i++;
      }
      i++;
      while (i < n && /[a-z]/.test(src[i])) i++;
    } else if (IDENT.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      i++;
      while (i < n && (IDENT.test(src[i]) || (src[i] === "." && /[0-9]/.test(src[s])))) i++;
    } else i++;
    out.push({ t: src.slice(s, i), s, nl });
    nl = false;
  }
  return out;
}

/** True when the token at `i` ends an operand: a `/` after it divides, and a line break after it can end a field's initializer. */
function endsOperand(toks: Token[], i: number): boolean {
  const t = toks[i];
  if (!t) return false;
  // a regular expression (a `/` alone divides)
  if (t.t.length > 1 && t.t[0] === "/") return true;
  // the second sign of a postfix ++ or --, right after an operand
  const before = toks[i - 1];
  if ((t.t === "+" || t.t === "-") && before?.t === t.t && before.s === t.s - 1) return endsOperand(toks, i - 2);
  return ENDS_OPERAND.test(t.t) && !KEYWORDS_BEFORE_REGEX.has(t.t);
}

const OPEN = new Set(["(", "[", "{"]);
const CLOSE = new Set([")", "]", "}"]);
const MODIFIERS = new Set(["static", "async", "get", "set", "accessor"]);

/** The index after the bracket that closes the one at `i`. */
function skipBalanced(toks: Token[], i: number): number {
  let depth = 0;
  for (; i < toks.length; i++) {
    if (OPEN.has(toks[i].t)) depth++;
    else if (CLOSE.has(toks[i].t) && --depth === 0) return i + 1;
  }
  return i;
}

/** A token that can start a class member after a line break that ends a field's initializer. */
const startsMember = (t: Token) => /^[A-Za-z_$#\u0080-￿'"]/.test(t.t) && t.t !== "in" && t.t !== "instanceof";

/** The instance fields a class's source text declares, and where its constructor calls super(). */
export function scanClass(src: string): Scan {
  const toks = tokenize(src);
  const fields: Scan["fields"] = [];
  let superAt: number | null = null;
  // the body's brace, after `class Name extends …`
  let i = 0;
  for (let depth = 0; i < toks.length; i++) {
    const t = toks[i].t;
    if (t === "(" || t === "[") depth++;
    else if (t === ")" || t === "]") depth--;
    else if (t === "{" && depth === 0) break;
  }
  i++;
  while (i < toks.length && toks[i].t !== "}") {
    if (toks[i].t === ";") {
      i++;
      continue;
    }
    if (toks[i].t === "static" && toks[i + 1]?.t === "{") {
      i = skipBalanced(toks, i + 1);
      continue;
    }
    let isStatic = false;
    for (;;) {
      const t = toks[i];
      const next = toks[i + 1];
      if (t?.t === "*") i++;
      else if (t && MODIFIERS.has(t.t) && next && !["(", "=", ";", "}"].includes(next.t) && !(t.t === "async" && next.nl)) {
        if (t.t === "static") isStatic = true;
        i++;
      } else break;
    }
    const key = toks[i];
    if (!key) break;
    let name: string | null = null;
    if (key.t === "[") i = skipBalanced(toks, i);
    else {
      name = key.t[0] === "'" || key.t[0] === '"' ? key.t.slice(1, -1) : key.t;
      i++;
    }
    if (toks[i]?.t === "(") {
      // a method: its parameters, then its body
      const body = skipBalanced(toks, i);
      const end = skipBalanced(toks, body);
      if (name === "constructor" && !isStatic) {
        for (let k = body; k < end - 1; k++) {
          if (toks[k].t === "super" && toks[k + 1].t === "(") {
            superAt = toks[k].s;
            break;
          }
        }
      }
      i = end;
      continue;
    }
    if (name !== null && !isStatic && !name.startsWith("#")) fields.push({ name, at: key.s });
    if (toks[i]?.t !== "=") continue;
    // the initializer: to a `;` or the class's `}` outside brackets, or to a line break before the next member
    i++;
    for (let depth = 0; i < toks.length; i++) {
      const t = toks[i];
      if (depth === 0) {
        if (t.t === ";") {
          i++;
          break;
        }
        if (t.t === "}") break;
        if (t.nl && endsOperand(toks, i - 1) && startsMember(t)) break;
      }
      if (OPEN.has(t.t)) depth++;
      else if (CLOSE.has(t.t)) depth--;
    }
  }
  return { fields, superAt };
}
