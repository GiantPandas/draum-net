/**
 * The shader file format with no three.js, so the CLI can read it too: a `*.shader.js` file's header and params
 * literals, the params a build gets, and GLSL compile errors mapped back to lines of the file. The conventions are
 * skap's (a literal header, a params schema, statuses ok / warn / broken with problems).
 */

export const SHADER_FORMAT = 1;
/** A shader file's name: `water.shader.js`. */
export const SHADER_FILE = /\.shader\.m?js$/;
export const SHADER_KINDS = ["material", "screen"] as const;
export type ShaderKind = (typeof SHADER_KINDS)[number];
/** The meshes `draum see` draws a material shader on; any other `--mesh` is an asset file. */
export const PREVIEW_MESHES = ["sphere", "plane", "box", "knot"] as const;

export type ShaderLevel = "error" | "warning";
export interface ShaderProblem {
  /** error: the shader is broken (it draws as the placeholder); warning: it works but is flagged. */
  level: ShaderLevel;
  message: string;
  /** In the shader file, when known (1-based). */
  line?: number;
  column?: number;
}
export type ShaderStatus = "ok" | "warn" | "broken";

export function shaderStatus(problems: ShaderProblem[]): ShaderStatus {
  return problems.some((p) => p.level === "error") ? "broken" : problems.some((p) => p.level === "warning") ? "warn" : "ok";
}

/** `export const shader = { … }`: a plain literal. */
export interface ShaderHeader {
  format: 1;
  kind: ShaderKind;
  name: string;
  tags: string[];
  description?: string;
  author?: string;
  license?: string;
}

export const HEADER_KEYS = ["format", "kind", "name", "tags", "description", "author", "license"];

/** Reads a shader header. Errors (no header, another format, no kind or name) make the shader broken. */
export function readShaderHeader(raw: unknown): { header: ShaderHeader | null; problems: ShaderProblem[] } {
  const problems: ShaderProblem[] = [];
  const error = (message: string) => problems.push({ level: "error", message });
  const warning = (message: string) => problems.push({ level: "warning", message });
  if (raw === undefined) {
    error(`not a shader: needs a header, export const shader = { format: ${SHADER_FORMAT}, kind: 'material', name: '…' }`);
    return { header: null, problems };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    error("the shader header must be an object literal");
    return { header: null, problems };
  }
  const r = raw as Record<string, unknown>;
  if (r.format !== SHADER_FORMAT) {
    error(r.format === undefined ? `the header needs format: ${SHADER_FORMAT}` : `shader format ${String(r.format)} is not one this engine reads (${SHADER_FORMAT})`);
  }
  if (!(SHADER_KINDS as readonly unknown[]).includes(r.kind)) {
    error(`the header needs kind: 'material' (a material for meshes) or 'screen' (a pass over the frame, for ScreenEffect), got ${shown(r.kind)}`);
  }
  if (typeof r.name !== "string" || !r.name.trim()) error("the header needs a name");
  for (const k of Object.keys(r)) if (!HEADER_KEYS.includes(k)) warning(`header: unknown key "${k}" (known: ${HEADER_KEYS.join(", ")})`);
  let tags: string[] = [];
  if (r.tags !== undefined) {
    if (Array.isArray(r.tags) && r.tags.every((t) => typeof t === "string")) tags = r.tags as string[];
    else warning("header: tags must be a list of strings");
  }
  const text = (k: "description" | "author" | "license") => {
    if (r[k] === undefined) return undefined;
    if (typeof r[k] === "string") return r[k] as string;
    warning(`header: ${k} must be a string`);
    return undefined;
  };
  if (problems.some((p) => p.level === "error")) return { header: null, problems };
  return {
    header: { format: 1, kind: r.kind as ShaderKind, name: (r.name as string).slice(0, 120), tags, description: text("description"), author: text("author"), license: text("license") },
    problems,
  };
}

// ---- params ----------------------------------------------------------------------------------------------------------

interface Base {
  label?: string;
}
export type ShaderParamSpec =
  | (Base & { type: "number" | "int"; default: number; min?: number; max?: number; step?: number })
  | (Base & { type: "boolean"; default: boolean })
  | (Base & { type: "color"; default: string })
  | (Base & { type: "select"; default: string; options: string[] })
  | (Base & { type: "string"; default: string })
  | (Base & { type: "vec2" | "vec3" | "vec4"; default: number[]; min?: number; max?: number; step?: number })
  | (Base & { type: "texture"; default: string | null });
export type ShaderParamSpecs = Record<string, ShaderParamSpec>;
export type ShaderParamType = ShaderParamSpec["type"];
/** A param's value as data: what params.json and a node's `params` hold. */
export type ShaderParamValue = number | boolean | string | number[] | null;

/** The keys each type takes besides type, default and label. */
const PARAM_KEYS: Record<ShaderParamType, string[]> = {
  number: ["min", "max", "step"],
  int: ["min", "max", "step"],
  boolean: [],
  color: [],
  select: ["options"],
  string: [],
  vec2: ["min", "max", "step"],
  vec3: ["min", "max", "step"],
  vec4: ["min", "max", "step"],
  texture: [],
};
export const SHADER_PARAM_TYPES = Object.keys(PARAM_KEYS) as ShaderParamType[];

const HEX = /^#[0-9a-fA-F]{6}$/;
/** The image files a texture param may name. */
export const IMAGE_FILE = /\.(png|jpe?g|webp|gif|avif)$/i;
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const VEC: Record<string, number> = { vec2: 2, vec3: 3, vec4: 4 };

/** A game-relative image path, as a texture param takes it ('textures/water.png'). */
export function isImagePath(v: unknown): v is string {
  return typeof v === "string" && IMAGE_FILE.test(v) && !v.startsWith("/") && !v.includes("://") && !v.split("/").includes("..");
}

function shown(v: unknown): string {
  if (v === undefined) return "nothing";
  try {
    return typeof v === "function" ? "a function" : JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}

/** One param's spec, or why it is not one. Unknown keys go in `warnings` and out of the spec. */
function readSpec(raw: unknown, warnings: string[]): ShaderParamSpec | string {
  // a bare default is a shorthand, as in skap; a list of 2 to 4 numbers is a vector
  if (typeof raw === "number") raw = { type: "number", default: raw };
  else if (typeof raw === "boolean") raw = { type: "boolean", default: raw };
  else if (typeof raw === "string") raw = { type: HEX.test(raw) ? "color" : "string", default: raw };
  else if (Array.isArray(raw) && raw.length >= 2 && raw.length <= 4 && raw.every(finite)) raw = { type: `vec${raw.length}`, default: raw };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "must be a spec object ({ type: 'number', default: 1 }) or a default value";
  const r = raw as Record<string, unknown>;
  const type = r.type as ShaderParamType;
  if (typeof type !== "string" || !(type in PARAM_KEYS)) return `type must be one of ${SHADER_PARAM_TYPES.join(", ")}, got ${shown(r.type)}`;
  for (const k of Object.keys(r)) if (!["type", "default", "label", ...PARAM_KEYS[type]].includes(k)) warnings.push(`unknown key "${k}" ignored (a ${type} takes ${["default", "label", ...PARAM_KEYS[type]].join(", ")})`);
  if (r.label !== undefined && typeof r.label !== "string") return "label must be a string";
  const base = r.label === undefined ? {} : { label: (r.label as string).slice(0, 80) };
  const range = () => {
    for (const k of ["min", "max", "step"] as const) if (r[k] !== undefined && !finite(r[k])) return `${k} must be a number`;
    if (r.step !== undefined && (r.step as number) <= 0) return "step must be above 0";
    if (finite(r.min) && finite(r.max) && r.min > r.max) return "min is above max";
    return null;
  };
  const outside = (v: number) => (finite(r.min) && v < r.min ? `below min ${r.min}` : finite(r.max) && v > r.max ? `above max ${r.max}` : null);
  switch (type) {
    case "number":
    case "int": {
      if (!finite(r.default)) return "default must be a number";
      if (type === "int" && !Number.isInteger(r.default)) return "default must be a whole number";
      const bad = range();
      if (bad) return bad;
      const o = outside(r.default);
      if (o) warnings.push(`default ${r.default} is ${o}`);
      return { ...base, type, default: r.default, min: r.min as number | undefined, max: r.max as number | undefined, step: r.step as number | undefined };
    }
    case "vec2":
    case "vec3":
    case "vec4": {
      const n = VEC[type];
      if (!Array.isArray(r.default) || r.default.length !== n || !r.default.every(finite)) return `default must be a list of ${n} numbers`;
      const bad = range();
      if (bad) return bad;
      for (const v of r.default as number[]) {
        const o = outside(v);
        if (o) {
          warnings.push(`default ${shown(r.default)} has ${v}, ${o}`);
          break;
        }
      }
      return { ...base, type, default: [...(r.default as number[])], min: r.min as number | undefined, max: r.max as number | undefined, step: r.step as number | undefined };
    }
    case "boolean":
      return typeof r.default === "boolean" ? { ...base, type, default: r.default } : "default must be true or false";
    case "color":
      return typeof r.default === "string" && HEX.test(r.default) ? { ...base, type, default: r.default.toLowerCase() } : 'default must be a "#rrggbb" colour';
    case "select": {
      const options = r.options;
      if (!Array.isArray(options) || !options.length || !options.every((o) => typeof o === "string")) return "options must be a list of strings";
      if (typeof r.default !== "string" || !options.includes(r.default)) return "default must be one of its options";
      return { ...base, type, default: r.default, options: [...options] };
    }
    case "string":
      return typeof r.default === "string" ? { ...base, type, default: r.default.slice(0, 2000) } : "default must be a string";
    case "texture":
      if (r.default === null || r.default === undefined) return { ...base, type, default: null };
      return isImagePath(r.default) ? { ...base, type, default: r.default } : "default must be an image file in the game folder ('textures/water.png') or null";
  }
}

/**
 * Reads a shader's `params` export. A param that is not a valid spec is an error (the build would get no value for
 * it); unknown keys in a spec and defaults outside min and max are warnings.
 */
export function readShaderParams(raw: unknown): { specs: ShaderParamSpecs; problems: ShaderProblem[] } {
  const specs: ShaderParamSpecs = {};
  const problems: ShaderProblem[] = [];
  if (raw === undefined || raw === null) return { specs, problems };
  if (typeof raw !== "object" || Array.isArray(raw)) return { specs, problems: [{ level: "error", message: "params must be an object literal of { name: spec }" }] };
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    const warnings: string[] = [];
    const s = readSpec(value, warnings);
    if (typeof s === "string") problems.push({ level: "error", message: `param "${name}": ${s}` });
    else specs[name] = s;
    for (const w of warnings) problems.push({ level: "warning", message: `param "${name}": ${w}` });
  }
  return { specs, problems };
}

/** One value as its spec allows it: clamped, rounded for int, or the default when it does not fit. */
export function coerceParam(s: ShaderParamSpec, v: unknown): ShaderParamValue {
  switch (s.type) {
    case "number":
    case "int": {
      let n = finite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : s.default;
      if (s.type === "int") n = Math.round(n);
      if (s.min !== undefined) n = Math.max(s.min, n);
      if (s.max !== undefined) n = Math.min(s.max, n);
      return n;
    }
    case "vec2":
    case "vec3":
    case "vec4": {
      const ok = Array.isArray(v) && v.length === VEC[s.type] && v.every(finite);
      return (ok ? (v as number[]) : s.default).map((x) => Math.min(s.max ?? Infinity, Math.max(s.min ?? -Infinity, x)));
    }
    case "boolean":
      return typeof v === "boolean" ? v : s.default;
    case "color":
      return typeof v === "string" && HEX.test(v) ? v.toLowerCase() : s.default;
    case "select":
      return typeof v === "string" && s.options.includes(v) ? v : s.default;
    case "string":
      return typeof v === "string" ? v.slice(0, 2000) : s.default;
    case "texture":
      return v === null || isImagePath(v) ? v : s.default;
  }
}

/** A param's type and range as the tools print it: `number 0 to 5, step 0.1`, `select: a, b`. */
export function paramSpecText(s: ShaderParamSpec): string {
  if (s.type === "number" || s.type === "int" || s.type === "vec2" || s.type === "vec3" || s.type === "vec4") {
    const range = s.min !== undefined || s.max !== undefined ? ` ${s.min ?? "…"} to ${s.max ?? "…"}` : "";
    return `${s.type}${range}${s.step !== undefined ? `, step ${s.step}` : ""}`;
  }
  return s.type === "select" ? `select: ${s.options.join(", ")}` : s.type;
}

/**
 * The values a build gets: every declared param from the values given (later sources win: params.json, then the
 * node's params) or its default. `unknown` lists the names given that the shader does not declare.
 */
export function resolveShaderParams(specs: ShaderParamSpecs, ...sources: Record<string, unknown>[]): { values: Record<string, ShaderParamValue>; unknown: string[] } {
  const given: Record<string, unknown> = Object.assign({}, ...sources);
  const values: Record<string, ShaderParamValue> = {};
  for (const [name, s] of Object.entries(specs)) values[name] = coerceParam(s, given[name]);
  return { values, unknown: Object.keys(given).filter((k) => !(k in specs)) };
}

// ---- GLSL errors -------------------------------------------------------------------------------------------------------

export interface GlslError {
  /** vertex or fragment */
  stage: string;
  message: string;
  /** The line of the compiled GLSL (1-based) and its text, when the log names one. */
  glslLine?: number;
  code?: string;
  /** The line of the shader file that has that text, when one does. */
  line?: number;
}

/**
 * The errors of a GLSL compile log (`ERROR: 0:42: 'foo' : undeclared identifier`), each with the line of the
 * compiled source it names and, found by that line's text and the lines around it, the line of the shader file it
 * came from.
 */
export function glslErrors(stage: string, log: string, glsl: string, fileText: string | null): GlslError[] {
  const src = glsl.split("\n").map((l) => l.trim());
  const file = fileText?.split("\n").map((l) => l.trim()) ?? [];
  const out: GlslError[] = [];
  for (const raw of log.split("\n")) {
    const l = raw.trim();
    if (!l) continue;
    const m = l.match(/^(?:ERROR|WARNING):\s*\d+:(\d+):\s*(.*)$/);
    if (!m) {
      if (/^ERROR/.test(l)) out.push({ stage, message: l.replace(/^ERROR:\s*/, "") });
      continue;
    }
    if (/^WARNING/.test(l)) continue;
    const glslLine = Number(m[1]);
    const code = src[glslLine - 1];
    out.push({ stage, message: m[2].trim(), glslLine, code, line: code ? fileLine(src, glslLine - 1, file) : undefined });
  }
  return out;
}

/**
 * The line of the file (1-based) that a line of the compiled GLSL came from: of the file's lines with that text on
 * them (alone, or with the template's quote or other JS around it), the one with the most lines above and below it
 * that match the GLSL's in order. A line as short as `}` is in many places; its neighbours say which.
 */
function fileLine(src: string[], at: number, file: string[]): number | undefined {
  const code = src[at];
  const same = (f: string, g: string) => f === g || f.includes(g);
  let candidates = file.flatMap((f, i) => (f === code ? [i] : []));
  if (!candidates.length) candidates = file.flatMap((f, i) => (f.includes(code) ? [i] : []));
  if (candidates.length <= 1) return candidates.length ? candidates[0] + 1 : undefined;
  // the non-blank lines from i outwards, in one direction
  const around = (lines: string[], i: number, dir: -1 | 1) => {
    const out: string[] = [];
    for (let j = i + dir; j >= 0 && j < lines.length && out.length < 12; j += dir) if (lines[j]) out.push(lines[j]);
    return out;
  };
  const score = (i: number) => {
    let n = 0;
    for (const dir of [-1, 1] as const) {
      const g = around(src, at, dir);
      const f = around(file, i, dir);
      for (let k = 0; k < g.length && k < f.length && same(f[k], g[k]); k++) n++;
    }
    return n;
  };
  let best = candidates[0];
  let top = score(best);
  for (const i of candidates.slice(1)) {
    const n = score(i);
    if (n > top) [best, top] = [i, n];
  }
  return best + 1;
}
