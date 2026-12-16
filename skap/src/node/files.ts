import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ParamValue } from "../runtime/params.js";

/** Writes through a temporary file, so a reader never sees half a file. */
export function writeAtomic(file: string, data: string | Uint8Array) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}

/** props/chest.asset.js → props/chest (the stem the side files are named by). */
export function stem(entry: string): string {
  return entry.replace(/\.asset\.m?js$/, "").replace(/\.m?js$/, "");
}

export function paramsFile(root: string, entry: string) {
  return path.join(root, `${stem(entry)}.params.json`);
}
export function feedbackFile(root: string, entry: string) {
  return path.join(root, `${stem(entry)}.feedback.md`);
}
export function workDir(root: string) {
  return path.join(root, ".skap");
}

/**
 * Where a command writes its output for an asset: `<folder>/<asset name><suffix>` beside the asset file, so the files
 * land in the same place whether the CLI started its own server (on the asset's folder) or used a viewer's (on a parent).
 */
export function besideAsset(root: string, entry: string, folder: string, suffix: string): string {
  return path.join(root, path.dirname(entry), folder, `${path.basename(stem(entry))}${suffix}`);
}

export function readParams(root: string, entry: string): Record<string, ParamValue> {
  const file = paramsFile(root, entry);
  if (!existsSync(file)) return {};
  try {
    const data = JSON.parse(readFileSync(file, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

export function writeParams(root: string, entry: string, values: Record<string, ParamValue>) {
  writeAtomic(paramsFile(root, entry), JSON.stringify(values, null, 2) + "\n");
}

/** Folders that hold no assets: tool output, dependencies, hidden folders. */
const SKIP = new Set(["node_modules", "exports", "thumbs", "dist"]);

/** The assets under a folder: every `*.asset.js`, by path relative to it (with / separators), sorted. */
export function listModels(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) walk(rel);
      } else if (/\.asset\.m?js$/.test(e.name)) out.push(rel);
    }
  };
  walk("");
  return out.sort();
}

// ---------------------------------------------------------------------------------------------------------------
// Notes: <model>.feedback.md, written by the viewer, read by the AI (as a file, or with `skap feedback`).

export type Vec3 = [number, number, number];

export interface Note {
  id: number;
  status: "open" | "done";
  part: string;
  time: string;
  point?: Vec3;
  screenshot?: string;
  /** The viewer's camera when the note was made, to show the same view again. */
  camera?: { position: Vec3; target: Vec3 };
  text: string;
  reply?: string;
}

const HEAD = /^## #(\d+) · (open|done) · (.*?) · (.*)$/;

function header(entry: string): string {
  return [
    `# Notes on ${entry}`,
    "",
    "Written by the skap viewer: each note is pinned to a point on the model, and its screenshot shows where.",
    `Close a note once it is dealt with: \`skap feedback ${entry} --done <n> --reply "what changed"\`.`,
    "",
  ].join("\n");
}

function num(n: number) {
  return Math.round(n * 100) / 100;
}

export function parseNotes(md: string): Note[] {
  const notes: Note[] = [];
  let cur: (Note & { body: string[] }) | null = null;
  const flush = () => {
    if (!cur) return;
    const body: string[] = [];
    const reply: string[] = [];
    for (const line of cur.body) {
      const point = line.match(/^Point \((-?[\d.e-]+), (-?[\d.e-]+), (-?[\d.e-]+)\) mm\.(?: Screenshot: (\S+))?$/);
      const camera = line.match(/^<!-- camera: (\[[^\]]*\]) (\[[^\]]*\]) -->$/);
      if (point) {
        cur.point = [Number(point[1]), Number(point[2]), Number(point[3])];
        if (point[4]) cur.screenshot = point[4];
      } else if (camera) {
        try {
          cur.camera = { position: JSON.parse(camera[1]), target: JSON.parse(camera[2]) };
        } catch {
          /* a hand-edited camera line: ignore */
        }
      } else if (/^> reply: ?/.test(line)) reply.push(line.replace(/^> reply: ?/, ""));
      else if (reply.length && line.startsWith("> ")) reply.push(line.slice(2));
      else body.push(line);
    }
    const { body: _b, ...note } = cur;
    notes.push({ ...note, text: body.join("\n").trim(), reply: reply.length ? reply.join("\n").trim() : undefined });
    cur = null;
  };
  for (const line of md.split(/\r?\n/)) {
    const m = line.match(HEAD);
    if (m) {
      flush();
      cur = { id: Number(m[1]), status: m[2] as Note["status"], part: m[3].replace(/^"|"$/g, ""), time: m[4].trim(), text: "", body: [] };
    } else if (cur) cur.body.push(line);
  }
  flush();
  return notes;
}

export function formatNotes(entry: string, notes: Note[]): string {
  const parts = [header(entry)];
  for (const n of notes) {
    parts.push(`## #${n.id} · ${n.status} · "${n.part}" · ${n.time}`, "");
    if (n.point) parts.push(`Point (${n.point.map(num).join(", ")}) mm.${n.screenshot ? ` Screenshot: ${n.screenshot}` : ""}`);
    if (n.camera) parts.push(`<!-- camera: ${JSON.stringify(n.camera.position.map(num))} ${JSON.stringify(n.camera.target.map(num))} -->`);
    parts.push("", n.text.trim(), "");
    if (n.reply) parts.push(...n.reply.split("\n").map((l, i) => (i === 0 ? `> reply: ${l}` : `> ${l}`)), "");
  }
  return parts.join("\n");
}

export function readNotes(root: string, entry: string): Note[] {
  const file = feedbackFile(root, entry);
  return existsSync(file) ? parseNotes(readFileSync(file, "utf8")) : [];
}

export function writeNotes(root: string, entry: string, notes: Note[]) {
  writeAtomic(feedbackFile(root, entry), formatNotes(entry, notes));
}

/** Local time as YYYY-MM-DD HH:mm, the machine's own zone. */
export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function addNote(root: string, entry: string, note: Omit<Note, "id" | "status" | "time" | "screenshot">, screenshotPng?: Buffer): Note {
  const notes = readNotes(root, entry);
  const id = notes.reduce((m, n) => Math.max(m, n.id), 0) + 1;
  let screenshot: string | undefined;
  if (screenshotPng) {
    screenshot = path.posix.join(".skap", "feedback", `${stem(entry).replace(/\//g, "_")}-${id}.png`);
    writeAtomic(path.join(root, screenshot), screenshotPng);
  }
  const full: Note = { ...note, id, status: "open", time: stamp(), screenshot };
  writeNotes(root, entry, [...notes, full]);
  return full;
}

export function updateNote(root: string, entry: string, id: number, patch: Partial<Pick<Note, "status" | "reply" | "text">>): Note {
  const notes = readNotes(root, entry);
  const note = notes.find((n) => n.id === id);
  if (!note) throw new Error(`no note #${id} in ${path.basename(feedbackFile(root, entry))}`);
  Object.assign(note, patch);
  writeNotes(root, entry, notes);
  return note;
}
