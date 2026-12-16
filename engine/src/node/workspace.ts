import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, type Stats } from "node:fs";
import path from "node:path";
import { SHADER_FILE } from "../engine/shader-format.js";
import { checkGame, checkShaderSource } from "./check.js";
import { fileStamp, inside, SKIP, workDir, writeAtomic } from "./files.js";
import { DIST, packageDir, VERSION } from "./paths.js";

/**
 * The game's files for the studio's explorer and code editor: list, read, write with a base hash (so a save never
 * overwrites a change it has not seen), make folders, rename, and delete to .draum/trash. Paths are game relative
 * with `/`. Everything here is an ordinary write to the game folder, the same files the agent edits.
 */

/** Files the editor opens as text. */
export const TEXT_EXT = new Set([".js", ".mjs", ".json", ".html", ".css", ".md", ".txt", ".glsl", ".vert", ".frag"]);
/** The largest file the editor reads or writes. */
export const MAX_TEXT = 2 * 1024 * 1024;

const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg", ".bmp", ".ktx2", ".hdr", ".exr"]);
const AUDIO_EXT = new Set([".mp3", ".ogg", ".wav", ".m4a", ".aac", ".flac", ".opus"]);

export type FileKind = "game" | "scene" | "script" | "asset" | "params" | "shader" | "playtest" | "ui" | "notes" | "doc" | "image" | "audio" | "other";

export interface FileEntry {
  path: string;
  size: number;
  /** Last modified, ms since the epoch. */
  mtime: number;
  hash: string;
  kind: FileKind;
  /** Whether the editor can open it (a text extension and at most MAX_TEXT bytes). */
  text: boolean;
}

export interface FileProblem {
  /** info is a habit that is listed, not counted (module-state). */
  level: "error" | "warning" | "info";
  line?: number;
  column?: number;
  message: string;
}

export type FsOp = { op: "mkdir"; path: string } | { op: "rename"; path: string; to: string } | { op: "delete"; path: string; base?: string };

export type ChangeEvent = "add" | "change" | "unlink" | "addDir" | "unlinkDir";
export interface FileChange {
  path: string;
  event: ChangeEvent;
  /** For add and change: the hash of the file when the message went out (absent if it was gone by then). */
  hash?: string;
}

/** A refused request: the server sends `body` with `status`. */
export class WorkspaceError extends Error {
  constructor(
    readonly status: number,
    readonly body: { error: string } & Record<string, unknown>,
  ) {
    super(body.error);
  }
}

function fail(status: number, error: string, extra: Record<string, unknown> = {}): never {
  throw new WorkspaceError(status, { error, ...extra });
}

/** First 16 hex chars of the sha1 of the bytes. */
export function hashOf(data: string | Uint8Array): string {
  return createHash("sha1").update(data).digest("hex").slice(0, 16);
}

/** The hash of a file on disk, or undefined when it is not a file (gone, or a folder). */
export function hashFile(abs: string): string | undefined {
  try {
    return hashOf(readFileSync(abs));
  } catch {
    return undefined;
  }
}

export function kindOf(rel: string): FileKind {
  const name = rel.slice(rel.lastIndexOf("/") + 1);
  const ext = path.extname(name).toLowerCase();
  if (rel === "game.js") return "game";
  if (rel === "game.feedback.md") return "notes";
  if (IMAGE_EXT.has(ext)) return "image";
  if (AUDIO_EXT.has(ext)) return "audio";
  if (/\.scene\.m?js$/.test(name)) return "scene";
  if (/\.asset\.m?js$/.test(name)) return "asset";
  if (/\.shader\.m?js$/.test(name)) return "shader";
  if (/\.params\.json$/.test(name)) return "params";
  if (/\.test\.m?js$/.test(name) || rel.startsWith("playtests/")) return "playtest";
  if (rel.startsWith("scripts/") || ext === ".js" || ext === ".mjs") return "script";
  if (rel === "ui.html" || ext === ".css") return "ui";
  if (ext === ".md") return "doc";
  return "other";
}

export const isTextPath = (rel: string) => TEXT_EXT.has(path.extname(rel).toLowerCase());

/**
 * A name the editor neither shows nor opens: a dot name, or a SKIP name in any case (on a case-insensitive disk, the
 * default on macOS and Windows, `Dist` is the dist folder).
 */
export const hiddenName = (name: string) => name.startsWith(".") || SKIP.has(name.toLowerCase());

/** Why a game-relative path (split into segments) is refused, or null. */
function refusedSegment(parts: string[]): string | null {
  const p = parts.find(hiddenName);
  if (p === undefined) return null;
  return p.startsWith(".") ? `"${p}" starts with a dot` : `"${p}" holds no game source`;
}

/**
 * The segments in the case the disk has them, as far as they exist: on a case-insensitive disk `Scripts/A.js` opens
 * scripts/a.js, and replies, problems and writes use scripts/a.js. Links are kept, not resolved.
 */
function diskCase(root: string, parts: string[]): string[] {
  const out: string[] = [];
  for (const [i, p] of parts.entries()) {
    const dir = path.join(root, ...out);
    const st = lstatOrNull(path.join(dir, p));
    if (!st) return [...out, ...parts.slice(i)];
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      // a folder that can be passed but not read: the name stays as given
    }
    const lower = p.toLowerCase();
    out.push(names.includes(p) ? p : (names.find((n) => n.toLowerCase() === lower && sameNode(lstatOrNull(path.join(dir, n)), st)) ?? p));
  }
  return out;
}

/**
 * A game-relative path after the path rules: relative, no empty or dot segments, no SKIP folder, inside the root, and
 * (through symlinks) its real path, or its nearest existing folder's, also inside the root under the same rules.
 * Gives the absolute path and the game-relative path, both in the case the disk has them (see diskCase).
 */
export function resolveGamePath(root: string, rel: unknown): { abs: string; rel: string } {
  if (typeof rel !== "string" || !rel) fail(400, "a path is required");
  if (path.isAbsolute(rel)) fail(403, `${rel}: give a path relative to the game folder`);
  const parts = rel.split(/[\\/]/);
  if (parts.some((p) => !p)) fail(400, `${rel}: empty path segment`);
  if (!inside(root, rel)) fail(403, `${rel}: leaves the game folder`);
  const why = refusedSegment(parts);
  if (why) fail(403, `${rel}: ${why}`);
  const disk = diskCase(root, parts);
  const abs = path.join(root, ...disk);
  let probe = abs;
  let real: string | null = null;
  while (real === null) {
    try {
      // .native gives the case on disk, so the rules below also see it
      real = realpathSync.native(probe);
    } catch {
      probe = path.dirname(probe);
    }
  }
  const realRel = path.relative(realpathSync.native(root), real);
  if (realRel.startsWith("..") || path.isAbsolute(realRel)) fail(403, `${rel}: leaves the game folder (through a link)`);
  const realWhy = realRel ? refusedSegment(realRel.split(path.sep)) : null;
  if (realWhy) fail(403, `${rel}: links to a refused folder (${realWhy})`);
  return { abs, rel: disk.join("/") };
}

/** The absolute path of a game-relative path, after the path rules (see resolveGamePath). */
export const gamePath = (root: string, rel: unknown): string => resolveGamePath(root, rel).abs;

/**
 * Every file and folder of the game an explorer shows: no hidden names (hiddenName), no links that leave the game. A
 * file that cannot be read (no permission, or gone since the folder was read) is left out; so is the content of a
 * folder that cannot be read.
 */
export function listWorkspace(root: string): { files: FileEntry[]; dirs: string[] } {
  const files: FileEntry[] = [];
  const dirs: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (hiddenName(e.name)) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      const abs = path.join(root, rel);
      if (e.isDirectory()) {
        dirs.push(rel);
        try {
          walk(rel);
        } catch {
          // an unreadable folder: listed, its content not
        }
        continue;
      }
      if (e.isSymbolicLink()) {
        // a link is shown when it may be opened: a file whose real path passes the rules (linked folders are not walked)
        try {
          gamePath(root, rel);
        } catch {
          continue;
        }
      } else if (!e.isFile()) continue;
      try {
        const st = statSync(abs);
        if (!st.isFile()) continue;
        files.push({ path: rel, size: st.size, mtime: Math.round(st.mtimeMs), hash: hashOf(readFileSync(abs)), kind: kindOf(rel), text: isTextPath(rel) && st.size <= MAX_TEXT });
      } catch {
        // unreadable, or gone since readdir (another tool's temporary file)
      }
    }
  };
  walk("");
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  dirs.sort();
  return { files, dirs };
}

function textFile(root: string, rel: unknown): { abs: string; rel: string } {
  const f = resolveGamePath(root, rel);
  if (!isTextPath(f.rel)) fail(415, `${f.rel}: not a text file (the editor opens ${[...TEXT_EXT].join(" ")})`);
  return f;
}

/** The file's bytes, or null when nothing is there. */
function readIfFile(abs: string, rel: string): Buffer | null {
  if (!existsSync(abs)) return null;
  const st = statSync(abs);
  if (!st.isFile()) fail(400, `${rel} is a folder`);
  if (st.size > MAX_TEXT) fail(413, `${rel} is larger than ${MAX_TEXT / 1024 / 1024} MB`);
  return readFileSync(abs);
}

export function readText(root: string, rel: unknown): { path: string; text: string; hash: string } {
  const f = textFile(root, rel);
  const bytes = readIfFile(f.abs, f.rel);
  if (!bytes) fail(404, `${f.rel}: no such file`);
  return { path: f.rel, text: bytes.toString("utf8"), hash: hashOf(bytes) };
}

/**
 * The static check of one file as the editor shows it: `draum check`'s problems for it, its habits (the message
 * after the rule, `busy-wait: …`), and JSON syntax.
 */
export function fileProblems(root: string, rel: string, text: string): FileProblem[] {
  if (/\.m?js$/.test(rel) || rel === "ui.html") {
    const stat = checkGame(root);
    // error-level habits are in problems too: they are listed once, with their rule
    const sites = new Set<object>(stat.habitSites);
    const problems: FileProblem[] = stat.problems.filter((p) => p.file === rel && !sites.has(p)).map(({ level, line, column, message }) => ({ level, line, column, message }));
    // a shader's header, params and default export, as draum check reads them (checkGame gives its parse error)
    const shader = SHADER_FILE.test(rel) ? checkShaderSource(text) : null;
    if (shader?.parsed) problems.push(...shader.problems.map(({ level, line, column, message }) => ({ level, line, column, message })));
    // every site, past check's cap of 3 per rule, so each gets its marker
    for (const h of stat.habitSites) if (h.file === rel) problems.push({ level: h.level, line: h.line, column: h.column, message: `${h.rule}: ${h.message}` });
    return problems;
  }
  if (rel.endsWith(".json")) {
    try {
      JSON.parse(text);
    } catch (e) {
      const msg = (e as Error).message;
      const pos = /at position (\d+)/.exec(msg);
      const message = msg.replace(/ in JSON at position \d+.*$/, "");
      if (!pos) return [{ level: "error", message }];
      const before = text.slice(0, Number(pos[1])).split("\n");
      return [{ level: "error", line: before.length, column: before.at(-1)!.length + 1, message }];
    }
  }
  return [];
}

/**
 * A text file as it is on disk, when it still hashes to `base` (the hash the client last saw, or null for a file that
 * must not exist yet). Otherwise 409 `{ error: "changed", path, text, hash }` with what is on disk now (text and hash
 * null when it was deleted).
 */
export function expectBase(root: string, rel: unknown, base: unknown): { path: string; abs: string; text: string | null; hash: string | null } {
  const f = textFile(root, rel);
  if (base !== null && typeof base !== "string") fail(400, "base must be the hash the file had when it was read, or null for a new file");
  const disk = readIfFile(f.abs, f.rel);
  const text = disk ? disk.toString("utf8") : null;
  const hash = disk ? hashOf(disk) : null;
  if (hash !== base) fail(409, "changed", { path: f.rel, text, hash });
  return { path: f.rel, abs: f.abs, text, hash };
}

/** Writes a text file (atomically) when the disk still holds what the client last saw, see expectBase. */
export function writeText(root: string, rel: unknown, text: unknown, base: unknown): { path: string; hash: string; problems: FileProblem[] } {
  const f = textFile(root, rel);
  if (typeof text !== "string") fail(400, "text must be a string");
  if (Buffer.byteLength(text) > MAX_TEXT) fail(413, `${f.rel}: larger than ${MAX_TEXT / 1024 / 1024} MB`);
  expectBase(root, rel, base);
  writeAtomic(f.abs, text);
  return { path: f.rel, hash: hashOf(text), problems: fileProblems(root, f.rel, text) };
}

/** mkdir, rename (file or folder; refuses when the target exists) and delete (moved to .draum/trash/<stamp>/<path>). */
export function fsOp(root: string, body: unknown): { ok: true } {
  const b = (body ?? {}) as Partial<FsOp> & { to?: unknown; base?: unknown };
  if (b.op === "mkdir") {
    const abs = gamePath(root, b.path);
    if (existsSync(abs)) fail(409, `${b.path} already exists`);
    mkdirSync(abs, { recursive: true });
    return { ok: true };
  }
  if (b.op === "rename") {
    const from = gamePath(root, b.path);
    // the new name as given (in the folder as it is on disk), so a rename can change only the case of a name
    const to = path.join(path.dirname(gamePath(root, b.to)), (b.to as string).split(/[\\/]/).at(-1)!);
    if (!lstatOrNull(from)) fail(404, `${b.path}: no such file or folder`);
    // on a case-insensitive disk `to` can name the same file in another case: that rename is allowed
    if (lstatOrNull(to) && !sameNode(lstatOrNull(from), lstatOrNull(to))) fail(409, `${b.to} already exists`);
    if (to.startsWith(from + path.sep)) fail(400, `cannot move ${b.path} into itself`);
    mkdirSync(path.dirname(to), { recursive: true });
    renameSync(from, to);
    return { ok: true };
  }
  if (b.op === "delete") {
    const { abs, rel } = resolveGamePath(root, b.path);
    const st = lstatOrNull(abs);
    if (!st) fail(404, `${b.path}: no such file or folder`);
    if (b.base !== undefined && st.isFile()) {
      const bytes = readFileSync(abs);
      if (hashOf(bytes) !== b.base) fail(409, "changed", { path: rel, text: isTextPath(rel) && bytes.length <= MAX_TEXT ? bytes.toString("utf8") : null, hash: hashOf(bytes) });
    }
    const trash = path.join(workDir(root), "trash");
    const stamp = fileStamp();
    let dest = "";
    for (let n = 1; !dest || lstatOrNull(dest); n++) dest = path.join(trash, n > 1 ? `${stamp}-${n}` : stamp, rel);
    mkdirSync(path.dirname(dest), { recursive: true });
    renameSync(abs, dest);
    return { ok: true };
  }
  fail(400, `unknown op ${JSON.stringify(b.op)} (mkdir, rename, delete)`);
}

function lstatOrNull(p: string): Stats | null {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
}

/** Whether two lstat results are the same file (on a case-insensitive disk two names in different case can be). */
const sameNode = (a: Stats | null, b: Stats | null) => !!a && !!b && a.ino === b.ino && a.dev === b.dev;

// ---------------------------------------------------------------------------------------------------------------
// Declarations for the code editor (Monaco's TypeScript service), as file:///node_modules/<pkg>/… paths.

export interface TypeLib {
  path: string;
  text: string;
}

let typeLibsCache: { libs: TypeLib[] } | null = null;

/** Every file under dir whose name matches, by path relative to dir with / separators. */
function filesUnder(dir: string, match: RegExp, rel = ""): string[] {
  const out: string[] = [];
  for (const e of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...filesUnder(dir, match, r));
    else if (match.test(e.name)) out.push(r);
  }
  return out;
}

/**
 * draum's declarations (dist/types) with index.d.ts and test.d.ts for `draum` and `draum/test` (the entries of
 * vite.lib.config.ts), all of @types/three (its package.json maps three/addons/* to examples/jsm/*), @types/webxr
 * (three's declarations reference it), and skap's declarations. Read once.
 */
export function typeLibs(): { libs: TypeLib[] } {
  if (typeLibsCache) return typeLibsCache;
  const libs: TypeLib[] = [];
  const add = (p: string, text: string) => libs.push({ path: `file:///node_modules/${p}`, text });
  const addDir = (pkg: string, dir: string, under: string, match: RegExp) => {
    for (const f of filesUnder(dir, match)) add(`${pkg}/${under ? `${under}/` : ""}${f}`, readFileSync(path.join(dir, f), "utf8"));
  };
  const DTS = /\.d\.[cm]?ts$/;

  addDir("draum", path.join(DIST, "types"), "dist/types", DTS);
  add("draum/index.d.ts", `export * from "./dist/types/engine/index.js";\n`);
  add("draum/test.d.ts", `export * from "./dist/types/engine/test.js";\n`);
  add("draum/package.json", JSON.stringify({ name: "draum", version: VERSION, type: "module", types: "./index.d.ts", exports: { ".": { types: "./index.d.ts" }, "./test": { types: "./test.d.ts" } } }, null, 2));

  for (const pkg of ["@types/three", "@types/webxr"]) {
    const dir = packageDir(pkg);
    addDir(pkg, dir, "", DTS);
    add(`${pkg}/package.json`, readFileSync(path.join(dir, "package.json"), "utf8"));
  }

  const skap = packageDir("skap");
  if (existsSync(path.join(skap, "dist", "types"))) {
    addDir("skap", path.join(skap, "dist", "types"), "dist/types", DTS);
    const pj = JSON.parse(readFileSync(path.join(skap, "package.json"), "utf8")) as { name: string; version: string; exports?: Record<string, unknown> };
    const exports: Record<string, { types: string }> = {};
    for (const [k, v] of Object.entries(pj.exports ?? {})) if (v && typeof v === "object" && "types" in v) exports[k] = { types: String(v.types) };
    add("skap/package.json", JSON.stringify({ name: pj.name, version: pj.version, type: "module", exports }, null, 2));
  }

  typeLibsCache = { libs };
  return typeLibsCache;
}
