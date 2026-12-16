/**
 * What a model declares in `export const params`. Each entry is a spec object, or a bare default value as a shorthand
 * (a number becomes `number`, a boolean `boolean`, a "#rrggbb" string `color`, any other string `string`).
 */
export type ParamValue = number | boolean | string;

interface Base {
  label?: string;
}
export type ParamSpec =
  | (Base & { type: "number" | "int"; default: number; min?: number; max?: number; step?: number })
  | (Base & { type: "boolean"; default: boolean })
  | (Base & { type: "color"; default: string })
  | (Base & { type: "select"; default: string; options: string[] })
  | (Base & { type: "string"; default: string });
export type ParamSpecs = Record<string, ParamSpec>;

const HEX = /^#[0-9a-fA-F]{6}$/;
const KEYS: Record<ParamSpec["type"], string[]> = {
  number: ["min", "max", "step"],
  int: ["min", "max", "step"],
  boolean: [],
  color: [],
  select: ["options"],
  string: [],
};

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** One param's spec, or why it is not one. Unknown keys are kept out of the spec and said in `notes`. */
function readSpec(raw: unknown, notes: string[]): ParamSpec | string {
  if (typeof raw === "number") raw = { type: "number", default: raw };
  else if (typeof raw === "boolean") raw = { type: "boolean", default: raw };
  else if (typeof raw === "string") raw = { type: HEX.test(raw) ? "color" : "string", default: raw };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "must be a spec object or a default value";
  const r = raw as Record<string, unknown>;
  const type = r.type as ParamSpec["type"];
  if (!(type in KEYS)) return `type must be one of ${Object.keys(KEYS).join(", ")}`;
  for (const k of Object.keys(r)) if (!["type", "default", "label", ...KEYS[type]].includes(k)) notes.push(`unknown key "${k}" ignored`);
  const label = r.label === undefined ? undefined : typeof r.label === "string" ? r.label.slice(0, 80) : null;
  if (label === null) return "label must be a string";
  const base = label === undefined ? {} : { label };
  switch (type) {
    case "number":
    case "int": {
      if (!finite(r.default)) return "default must be a number";
      for (const k of ["min", "max", "step"] as const) if (r[k] !== undefined && !finite(r[k])) return `${k} must be a number`;
      if (r.step !== undefined && (r.step as number) <= 0) return "step must be above 0";
      if (finite(r.min) && finite(r.max) && r.min > r.max) return "min is above max";
      return { ...base, type, default: r.default, min: r.min as number | undefined, max: r.max as number | undefined, step: r.step as number | undefined };
    }
    case "boolean":
      return typeof r.default === "boolean" ? { ...base, type, default: r.default } : "default must be true or false";
    case "color":
      return typeof r.default === "string" && HEX.test(r.default) ? { ...base, type, default: r.default.toLowerCase() } : 'default must be a "#rrggbb" color';
    case "select": {
      const options = r.options;
      if (!Array.isArray(options) || !options.length || !options.every((o) => typeof o === "string")) return "options must be a list of strings";
      if (typeof r.default !== "string" || !options.includes(r.default)) return "default must be one of its options";
      return { ...base, type, default: r.default, options: [...options] };
    }
    case "string":
      return typeof r.default === "string" ? { ...base, type, default: r.default.slice(0, 2000) } : "default must be a string";
  }
}

/** Reads a model's `params` export; bad entries are left out and said in `errors`. */
export function readParamSpecs(raw: unknown): { specs: ParamSpecs; errors: string[] } {
  const specs: ParamSpecs = {};
  const errors: string[] = [];
  if (raw === undefined || raw === null) return { specs, errors };
  if (typeof raw !== "object" || Array.isArray(raw)) return { specs, errors: ["params must be an object"] };
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    const notes: string[] = [];
    const s = readSpec(value, notes);
    if (typeof s === "string") errors.push(`param "${name}": ${s}`);
    else specs[name] = s;
    for (const n of notes) errors.push(`param "${name}": ${n}`);
  }
  return { specs, errors };
}

/** One value as its spec allows it: clamped, rounded for int, or the default when it does not fit. */
export function coerce(s: ParamSpec, v: unknown): ParamValue {
  switch (s.type) {
    case "number":
    case "int": {
      let n = finite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : s.default;
      if (s.type === "int") n = Math.round(n);
      if (s.min !== undefined) n = Math.max(s.min, n);
      if (s.max !== undefined) n = Math.min(s.max, n);
      return n;
    }
    case "boolean":
      return typeof v === "boolean" ? v : s.default;
    case "color":
      return typeof v === "string" && HEX.test(v) ? v.toLowerCase() : s.default;
    case "select":
      return typeof v === "string" && s.options.includes(v) ? v : s.default;
    case "string":
      return typeof v === "string" ? v.slice(0, 2000) : s.default;
  }
}

/** The values a build gets: every declared param, from the given value or the default. Undeclared values are dropped. */
export function resolveParams(specs: ParamSpecs, values: Record<string, unknown> = {}): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const [name, s] of Object.entries(specs)) out[name] = coerce(s, values[name]);
  return out;
}
