import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { readHeader, type Header, type Problem } from "../runtime/header.js";
import { checkSource, type SourceError } from "../shared/check.js";

export interface GraphError extends SourceError {
  file: string;
}

/** A path inside `root` given as a model-relative path, or null if it leaves the root. */
export function inside(root: string, rel: string): string | null {
  const abs = path.resolve(root, rel);
  const r = path.relative(root, abs);
  return r && !r.startsWith("..") && !path.isAbsolute(r) ? abs : null;
}

export const ASSET_SUFFIX = /\.asset\.m?js$/;

export interface Graph {
  error?: GraphError;
  /** The asset file and every file it imports, relative to root. */
  files: string[];
  /** The header, read from its literal. */
  header?: Header;
  /** The params literal, when params is one. */
  params?: unknown;
  /** Header warnings and notes (errors are in `error`). */
  problems: Problem[];
}

/**
 * The static check of an asset, with nothing run: the entry is named `*.asset.js` and has a valid header literal and a
 * default export; it and every file it imports parse, import only what the page provides, and exist inside the asset's
 * folder. The first error is returned with its file (relative to root) and line.
 */
export function checkGraph(root: string, entry: string): Graph {
  const problems: Problem[] = [];
  const out = (rest: Omit<Graph, "problems">): Graph => ({ ...rest, problems });
  if (!ASSET_SUFFIX.test(entry)) return out({ error: { file: entry, message: "asset files are named <name>.asset.js (helper modules they import are plain .js)" }, files: [] });
  let header: Header | undefined;
  let params: unknown;
  const seen = new Set<string>();
  const queue: { file: string; from?: { file: string; spec: string } }[] = [{ file: entry }];
  const files: string[] = [];
  while (queue.length) {
    const { file, from } = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const abs = inside(root, file);
    if (!abs) return out({ error: { file: from?.file ?? file, message: `"${from?.spec ?? file}" is outside the asset's folder` }, files });
    if (!existsSync(abs) || !statSync(abs).isFile()) {
      return out({ error: { file: from?.file ?? file, message: from ? `cannot find "${from.spec}" (imported by ${from.file})` : `cannot find ${file}` }, files });
    }
    files.push(file);
    if (!/\.m?js$/.test(file)) continue;
    const result = checkSource(readFileSync(abs, "utf8"));
    if (result.error) return out({ error: { file, ...result.error }, files });
    if (file === entry) {
      const h = result.statics.asset;
      if (h && !h.literal) return out({ error: { file, line: h.line, column: h.column, message: "the asset header must be a plain literal (no variables or calls), so tools can read it without running the file" }, files });
      const read = readHeader(h?.value);
      const first = read.problems.find((p) => p.level === "error");
      if (first) return out({ error: { file, line: h?.line, column: h?.column, message: first.message }, files });
      header = read.header!;
      problems.push(...read.problems.map((p) => ({ ...p, file, line: h?.line })));
      if (!result.hasDefault) {
        return out({ error: { file, message: "an asset needs `export default function build(params) { … }` returning a THREE.Object3D or BufferGeometry" }, files, header });
      }
      const p = result.statics.params;
      if (p && !p.literal) problems.push({ level: "note", file, line: p.line, message: "params is not a plain literal, so an editor cannot show it without building the asset" });
      params = p?.value;
    }
    for (const spec of result.relative) {
      const next = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
      queue.push({ file: next, from: { file, spec } });
    }
  }
  return out({ files, header, params });
}
