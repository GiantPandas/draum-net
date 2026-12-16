import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The package's own folder (where dist/, templates/ and examples/ are), wherever it is installed. */
export const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const DIST = path.join(PKG_ROOT, "dist");
export const VERSION: string = JSON.parse(readFileSync(path.join(PKG_ROOT, "package.json"), "utf8")).version;

const require = createRequire(import.meta.url);

/** An installed package's folder, found along Node's own lookup paths (some packages export no main entry). */
export function packageDir(name: string): string {
  if (name === "draum") return path.join(DIST, "lib");
  for (const dir of require.resolve.paths(name) ?? []) {
    const pj = path.join(dir, name, "package.json");
    if (existsSync(pj)) return path.dirname(pj);
  }
  throw new Error(`cannot find the ${name} package; run npm install`);
}

/** The path as the user would type it from `cwd`: relative when it is under it, else absolute. */
export function shown(p: string, cwd = process.cwd()): string {
  const rel = path.relative(cwd, p);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel : p;
}
