import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Writes through a temporary file, so a reader never sees half a file. */
export function writeAtomic(file: string, data: string | Uint8Array) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}

/** The folder of the game's tool output (shots, traces, recordings, the dev server's address). */
export function workDir(root: string) {
  return path.join(root, ".draum");
}

/** A path inside `root` given as a game-relative path, or null if it leaves the root. */
export function inside(root: string, rel: string): string | null {
  const abs = path.resolve(root, rel);
  const r = path.relative(root, abs);
  return r && !r.startsWith("..") && !path.isAbsolute(r) ? abs : null;
}

/** Folders that hold no game source: tool output, dependencies, builds, hidden folders. */
export const SKIP = new Set(["node_modules", "dist", "exports", "thumbs"]);

/** Every file under the game folder whose name matches, by path relative to it (with / separators), sorted. */
export function listFiles(root: string, match: RegExp): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) walk(rel);
      } else if (match.test(e.name)) out.push(rel);
    }
  };
  walk("");
  return out.sort();
}

export const sceneFiles = (root: string) => listFiles(root, /\.scene\.m?js$/);
export const testFiles = (root: string) => listFiles(root, /\.test\.m?js$/);
export const assetFiles = (root: string) => listFiles(root, /\.asset\.m?js$/);

/** Local time as YYYY-MM-DD HH:mm, the machine's own zone. */
export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** A file name stamp, YYYYMMDD-HHmmss. */
export function fileStamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** A path in dir that does not exist yet: <prefix>-<stamp>.<ext>, with -2, -3… when runs land in the same second. */
export function freshFile(dir: string, prefix: string, ext: string): string {
  const base = `${prefix}-${fileStamp()}`;
  for (let n = 1; ; n++) {
    const f = path.join(dir, `${base}${n > 1 ? `-${n}` : ""}.${ext}`);
    if (!existsSync(f)) return f;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Notes: game.feedback.md, written by the dev page, read by the agent (as a file, or with `draum feedback`).

export type Vec3 = [number, number, number];

export interface Note {
  id: number;
  status: "open" | "done";
  /** The node it is pinned to (its path), or "game". */
  node: string;
  time: string;
  /** Game time and tick of the moment. */
  at?: { t: number; tick: number };
  point?: Vec3;
  screenshot?: string;
  /** The input up to that moment, to replay it: `draum see --replay note:<id>`. */
  recording?: string;
  text: string;
  reply?: string;
}

export const feedbackFile = (root: string) => path.join(root, "game.feedback.md");

const HEAD = /^## #(\d+) · (open|done) · (.*?) · (.*)$/;

function header(): string {
  return [
    "# Notes on the game",
    "",
    "Written by the draum dev page: each note is pinned to a node (or the game) at a moment of play, with a screenshot",
    "and the recording up to that moment. See it with `draum see --replay note:<n>`.",
    'Close a note once it is dealt with: `draum feedback --done <n> --reply "what changed"`.',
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
      const moment = line.match(/^At ([\d.]+) s \(tick (\d+)\)(?:, point \((-?[\d.e-]+), (-?[\d.e-]+), (-?[\d.e-]+)\))?\.(?: Screenshot: (\S+))?(?: Recording: (\S+))?$/);
      if (moment) {
        cur.at = { t: Number(moment[1]), tick: Number(moment[2]) };
        if (moment[3] !== undefined) cur.point = [Number(moment[3]), Number(moment[4]), Number(moment[5])];
        if (moment[6]) cur.screenshot = moment[6];
        if (moment[7]) cur.recording = moment[7];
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
      cur = { id: Number(m[1]), status: m[2] as Note["status"], node: m[3].replace(/^"|"$/g, ""), time: m[4].trim(), text: "", body: [] };
    } else if (cur) cur.body.push(line);
  }
  flush();
  return notes;
}

export function formatNotes(notes: Note[]): string {
  const parts = [header()];
  for (const n of notes) {
    parts.push(`## #${n.id} · ${n.status} · "${n.node}" · ${n.time}`, "");
    if (n.at) {
      parts.push(
        `At ${num(n.at.t)} s (tick ${n.at.tick})${n.point ? `, point (${n.point.map(num).join(", ")})` : ""}.${n.screenshot ? ` Screenshot: ${n.screenshot}` : ""}${n.recording ? ` Recording: ${n.recording}` : ""}`,
      );
    }
    parts.push("", n.text.trim(), "");
    if (n.reply) parts.push(...n.reply.split("\n").map((l, i) => (i === 0 ? `> reply: ${l}` : `> ${l}`)), "");
  }
  return parts.join("\n");
}

export function readNotes(root: string): Note[] {
  const file = feedbackFile(root);
  return existsSync(file) ? parseNotes(readFileSync(file, "utf8")) : [];
}

export function writeNotes(root: string, notes: Note[]) {
  writeAtomic(feedbackFile(root), formatNotes(notes));
}

export function addNote(
  root: string,
  note: Omit<Note, "id" | "status" | "time" | "screenshot" | "recording">,
  files: { screenshotPng?: Buffer; recording?: unknown } = {},
): Note {
  const notes = readNotes(root);
  const id = notes.reduce((m, n) => Math.max(m, n.id), 0) + 1;
  let screenshot: string | undefined;
  let recording: string | undefined;
  if (files.screenshotPng) {
    screenshot = `.draum/feedback/note-${id}.png`;
    writeAtomic(path.join(root, screenshot), files.screenshotPng);
  }
  if (files.recording) {
    recording = `.draum/feedback/note-${id}.json`;
    writeAtomic(path.join(root, recording), JSON.stringify(files.recording) + "\n");
  }
  const full: Note = { ...note, id, status: "open", time: stamp(), screenshot, recording };
  writeNotes(root, [...notes, full]);
  return full;
}

export function updateNote(root: string, id: number, patch: Partial<Pick<Note, "status" | "reply" | "text">>): Note {
  const notes = readNotes(root);
  const note = notes.find((n) => n.id === id);
  if (!note) throw new Error(`no note #${id} in game.feedback.md`);
  // An undefined value in the patch means "leave this field alone", not "clear it": Object.assign
  // would copy the undefined and corrupt the note (a wiped status breaks parseNotes' header regex).
  if (patch.status !== undefined) note.status = patch.status;
  if (patch.reply !== undefined) note.reply = patch.reply;
  if (patch.text !== undefined) note.text = patch.text;
  writeNotes(root, notes);
  return note;
}

/** The recordings the dev page saved, newest last. */
export function listRecordings(root: string): string[] {
  const dir = path.join(workDir(root), "recordings");
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => `.draum/recordings/${f}`) : [];
}
