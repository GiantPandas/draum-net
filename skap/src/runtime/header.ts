/**
 * The asset header and problem levels, with no three.js: read by the runtime and, statically, by the CLI.
 */

export type Units = "m" | "cm" | "mm";
export const UNIT_SCALE: Record<Units, number> = { m: 1, cm: 0.01, mm: 0.001 };

/** The asset format version this runtime reads. */
export const FORMAT = 1;
export const ASSET_TYPES = ["prop", "character", "creature", "vehicle", "weapon", "building", "foliage", "terrain", "effect", "part"];

export type Level = "error" | "warning" | "note";
export interface Problem {
  /** error: the asset is broken; warning: it works but is flagged; note: for information. */
  level: Level;
  message: string;
  file?: string;
  line?: number;
  column?: number;
}
export type Status = "ok" | "warn" | "broken";

export function statusOf(problems: Problem[]): Status {
  return problems.some((p) => p.level === "error") ? "broken" : problems.some((p) => p.level === "warning") ? "warn" : "ok";
}

/** Limits a model sets for itself; `check` warns when it is over them. */
export interface Budget {
  triangles?: number;
  drawCalls?: number;
  materials?: number;
  /** Largest texture side, in pixels. */
  texture?: number;
  bones?: number;
}

/** The asset's header: `export const asset = { … }`, a plain literal. */
export interface Header {
  format: number;
  type: string;
  name: string;
  tags: string[];
  description?: string;
  author?: string;
  license?: string;
  units: Units;
  budget: Budget;
  /** Triangle ratios of the LODs the asset asks for, e.g. [0.5, 0.2]. */
  lods: number[];
}

const BUDGET_KEYS = ["triangles", "drawCalls", "materials", "texture", "bones"];
const HEADER_KEYS = ["format", "type", "name", "tags", "description", "author", "license", "units", "budget", "lods"];

/** Reads an asset header. Errors (no header, unknown format, no type or name) make the asset broken. */
export function readHeader(raw: unknown): { header: Header | null; problems: Problem[] } {
  const problems: Problem[] = [];
  const error = (message: string) => problems.push({ level: "error", message });
  const warning = (message: string) => problems.push({ level: "warning", message });
  if (raw === undefined) {
    error(`not an asset: needs a header, export const asset = { format: ${FORMAT}, type: 'prop', name: '…' }`);
    return { header: null, problems };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    error("the asset header must be an object literal");
    return { header: null, problems };
  }
  const r = raw as Record<string, unknown>;
  if (r.format !== FORMAT) error(r.format === undefined ? `the header needs format: ${FORMAT}` : `asset format ${String(r.format)} is not one this runtime reads (${FORMAT})`);
  if (typeof r.type !== "string" || !/^[a-z][a-z0-9-]*$/.test(r.type)) error(`the header needs a type in lowercase, one of ${ASSET_TYPES.join(", ")} or the game's own`);
  else if (!ASSET_TYPES.includes(r.type)) problems.push({ level: "note", message: `type "${r.type}" is the game's own (known types: ${ASSET_TYPES.join(", ")})` });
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
  const header: Header = {
    format: r.format as number,
    type: String(r.type),
    name: String(r.name ?? "").slice(0, 120),
    tags,
    description: text("description"),
    author: text("author"),
    license: text("license"),
    units: readUnits(r.units, warning),
    budget: readBudget(r.budget, warning),
    lods: readLods(r.lods, warning),
  };
  return { header: problems.some((p) => p.level === "error") ? null : header, problems };
}

function readBudget(raw: unknown, warning: (m: string) => void): Budget {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    warning("header: budget must be an object, e.g. { triangles: 3000, materials: 2 }");
    return {};
  }
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!BUDGET_KEYS.includes(k)) warning(`header: budget has an unknown key "${k}" (known: ${BUDGET_KEYS.join(", ")})`);
    else if (typeof v !== "number" || !(v > 0)) warning(`header: budget.${k} must be a number above 0`);
    else out[k] = v;
  }
  return out;
}

function readLods(raw: unknown, warning: (m: string) => void): number[] {
  if (raw === undefined) return [];
  const ok = Array.isArray(raw) && raw.every((r, i) => typeof r === "number" && r > 0 && r < 1 && (i === 0 || r < raw[i - 1]));
  if (!ok) {
    warning("header: lods must be triangle ratios between 0 and 1, largest first, e.g. [0.5, 0.2]");
    return [];
  }
  return raw as number[];
}

function readUnits(raw: unknown, warning: (m: string) => void): Units {
  if (raw === undefined) return "m";
  if (typeof raw === "string" && raw in UNIT_SCALE) return raw as Units;
  warning(`header: units must be "m", "cm" or "mm"; using metres`);
  return "m";
}
