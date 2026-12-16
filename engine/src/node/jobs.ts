import * as acorn from "acorn";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "playwright";
import { isDeviceName, isKeyCode, KEY_CODE_EXAMPLES } from "../engine/device-names.js";
import type { Timeline } from "../engine/hash.js";
import type { InputEvent } from "../engine/input.js";
import type { CameraSpec, Recording } from "../engine/page.js";
import type { FrameSummary, TreeNode } from "../engine/report.js";
import type { ShaderReport, ShaderSite } from "../engine/shader-check.js";
import { paramSpecText, shaderStatus, type ShaderParamValue, type ShaderProblem } from "../engine/shader-format.js";
import type { TestResult } from "../engine/test.js";
import { checkGame, checkShaderFile, explainLoadError, parseFile, shaderFiles, type GameCheck, type ShaderSourceCheck, type SourceProblem } from "./check.js";
import { checkAssets } from "./skap.js";
import { freshFile, inside, readNotes, testFiles, workDir, writeAtomic } from "./files.js";
import type { Habit } from "./habits.js";
import { shown } from "./paths.js";
import type { Booted, PageLog, PageSession, Renderer } from "./renderer.js";

/**
 * The jobs the CLI sends to a server's headless renderer: run, see, playtest and check. Each returns the text the CLI
 * prints; files (traces, screenshots) go under the game's .draum folder unless the job names a path.
 */

/** Scripted input as the CLI flags give it, in seconds; turned into tick events once the game's tick rate is known. */
export interface InputSpec {
  hold?: { action: string; from: number; to?: number; strength?: number }[];
  press?: { action: string; at: number; for?: number }[];
}

interface Common {
  /** Where paths in the output are shown from. */
  cwd: string;
  scene?: string;
  seed?: number;
  input?: InputSpec;
  /** A recording (or a run's or a test's trace file) to replay: its scene, seed and input, or the test run again. Relative to cwd. */
  replay?: string;
}

export type Job =
  | (Common & { kind: "run"; seconds?: number; trace?: string[]; every?: number; json?: boolean; /** draw every frame, timed */ frames?: boolean })
  | (Common & {
      kind: "see";
      /** default: the end of a replay, or 1 s */
      at?: number[];
      camera?: CameraSpec;
      scale?: number;
      out?: string;
      /** shoot the stage without the game's HUD overlays (.draum-ui) — a clean 3D frame for QA and marketing */
      hideHud?: boolean;
      /** A shader file to draw instead of the game (from the game folder), on `mesh` with `params`. */
      shader?: string;
      mesh?: string;
      params?: Record<string, unknown>;
    })
  | (Common & { kind: "tree"; /** default: the end of a replay, or 0 (ready has run, nothing ticked) */ at?: number })
  | (Common & { kind: "inspect"; node: string; /** as for tree */ at?: number })
  | { kind: "playtest"; cwd: string; files?: string[]; grep?: string; shots?: boolean }
  | { kind: "check"; cwd: string; seconds?: number; /** one shader file in detail (from the game folder) */ shader?: string };

export interface JobResult {
  ok: boolean;
  text: string;
  /** Files the job wrote, relative to cwd. */
  files?: string[];
}

export interface JobContext {
  renderer: Renderer;
  root: string;
}

const MAX_SECONDS = 600;

export async function runJob(ctx: JobContext, job: Job): Promise<JobResult> {
  try {
    switch (job.kind) {
      case "run":
        return await run(ctx, job);
      case "see":
        return await see(ctx, job);
      case "tree":
        return await treeJob(ctx, job);
      case "inspect":
        return await inspectJob(ctx, job);
      case "playtest":
        return await playtest(ctx, job);
      case "check":
        return await check(ctx, job);
      default:
        return { ok: false, text: `unknown job ${(job as { kind: string }).kind}` };
    }
  } finally {
    // the page booted ahead for this job's next session: a later job boots its own, from the files as they are then
    ctx.renderer.dropSpare(ctx);
  }
}

// ---- formatting ---------------------------------------------------------------------------------------------------------

const sec = (t: number) => `${t.toFixed(2)} s`;

function num(x: unknown): string {
  return typeof x === "number" ? String(Math.round(x * 100) / 100) : String(x);
}

/** `1 timer`, `2 timers`. */
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** `a`, `a and b`, `a, b, and c`. */
function list(items: string[]): string {
  return items.length < 3 ? items.join(" and ") : `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

/** A value from the page, short: vectors as (x, y, z), nodes as <Name>, objects of a class by its name, the rest as JSON. */
export function show(v: unknown): string {
  if (Array.isArray(v) && v.length >= 2 && v.length <= 4 && v.every((x) => typeof x === "number")) return `(${v.map(num).join(", ")})`;
  if (typeof v === "number") return num(v);
  if (typeof v === "string") return JSON.stringify(v);
  if (v && typeof v === "object" && "node" in v && Object.keys(v).length === 1) return `<${(v as { node: string }).node}>`;
  if (v && typeof v === "object" && "class" in v && typeof (v as { class: unknown }).class === "string") {
    const c = v as { class: string; size?: number };
    return c.size === undefined ? c.class : `${c.class}(${c.size})`;
  }
  const s = JSON.stringify(v);
  return s === undefined ? String(v) : s.length > 120 ? s.slice(0, 120) + "…" : s;
}

/** A page message with the game's URLs as game paths (no server address, no /g/<gen>/). */
const gamePaths = (text: string) => text.replace(/\bhttps?:\/\/[^\s/]+\/g\/\d+\//g, "");

/** A game error: where, what, the node and what it was doing, how often. */
function errorLine(e: { at?: string; message: string; node?: string; during?: string; count: number; t: number }): string {
  return `${e.at ? e.at + "  " : ""}${gamePaths(e.message)}${e.node ? `  (${e.node}${e.during ? `, in ${e.during}` : ""})` : e.during ? `  (in ${e.during})` : ""}  ${e.count > 1 ? `×${e.count} from` : "at"} ${sec(e.t)}`;
}

type NodeState = Record<string, unknown> & { path: string; type: string; script?: string; position: unknown };

/** The run report's node lines: path, type, where, how it moves, its script's fields. */
function nodeLines(nodes: NodeState[]): string[] {
  return nodes.map((n) => {
    const bits = [`${n.path}`, n.script ? `${n.script}: ${n.type}` : String(n.type), `at ${show(n.position)}`];
    if (n.velocity) bits.push(`vel ${show(n.velocity)}`);
    if (n.onFloor !== undefined) bits.push(n.onFloor ? "on floor" : "in air");
    if (n.sleeping) bits.push("sleeping");
    if (n.status && n.status !== "ok") bits.push(`asset ${n.status}`);
    if (n.playing) bits.push(`playing ${n.playing}`);
    if (n.instances !== undefined) bits.push(`${n.active}/${n.instances} instances active`);
    if (n.visible === false) bits.push("hidden");
    const fields = n.fields ? Object.entries(n.fields as Record<string, unknown>).map(([k, v]) => `${k}=${show(v)}`) : [];
    return `  ${bits.join("  ")}${fields.length ? `  · ${fields.join(" ")}` : ""}`;
  });
}

/** Frame cost from the page: per frame on average, split into its parts. */
function frameText(f: FrameSummary): string {
  return `${f.avgMs.toFixed(2)} ms (prepareRender ${f.prepareMs.toFixed(2)}, render CPU ${f.renderMs.toFixed(2)}, GPU wait ${f.gpuMs.toFixed(2)})`;
}

const count = (n: number) => n.toLocaleString("en");

/** `file:line:col` of a static problem (as much of it as it has). */
function where(p: { file: string; line?: number; column?: number }): string {
  return `${p.file}${p.line ? `:${p.line}${p.column ? ":" + p.column : ""}` : ""}`;
}

function bootFailure(booted: Booted, root: string, stat: GameCheck): string {
  const lines = ["The game did not load."];
  const problems = booted.error?.problems?.filter((p) => p.level === "error");
  if (problems?.length) for (const p of problems) lines.push(`  ${problemLine(root, p)}`);
  else lines.push(`  ${problemLine(root, { at: booted.error?.at, message: booted.error?.message ?? "unknown error" })}`);
  const errors = staticErrors(stat);
  if (errors.length) lines.push("errors in the files:", ...errors.map((p) => `  ${where(p)}  ${p.message}`));
  return lines.join("\n");
}

function staticProblems(problems: SourceProblem[]): string[] {
  return problems.map((p) => `  ${p.level === "error" ? "error" : "warning"}  ${where(p)}  ${p.message}`);
}

// ---- load errors ---------------------------------------------------------------------------------------------------------

type Info = Awaited<ReturnType<NonNullable<Window["draum"]>["info"]>>;

/** The static check's errors that are not habits (the habits block lists those). */
function staticErrors(stat: GameCheck): SourceProblem[] {
  return stat.problems.filter((p) => p.level === "error" && !("rule" in p));
}

/** A load problem: where (V8's link error, which names no file, mapped to the import) and what. */
function problemLine(root: string, p: { at?: string; message: string }): string {
  if (p.at) return `${p.at}  ${gamePaths(p.message)}`;
  const explained = explainLoadError(root, p.message);
  return explained ? `${where(explained)}: ${explained.message}` : gamePaths(p.message);
}

/**
 * Where a scene that did not load failed, for the page, whose error names no file: V8's link error mapped to the
 * import, else the first error check finds in the files the scene imports (a syntax error, an import a game cannot
 * make). The page puts it in the scene's error, so changeScene's error and a playtest's log name the file too.
 */
export function sceneLoadSite(root: string, scene: string, message: string): { at: string; message: string } | null {
  const explained = explainLoadError(root, message);
  if (explained) return { at: where(explained), message: explained.message };
  const files = importsOf(root, scene);
  const p = staticErrors(checkGame(root)).find((e) => files.has(e.file) && e.line);
  if (!p) return null;
  // V8's syntax error names the token; for the rest (an import a game cannot make) check's message says why
  return { at: where(p), message: message.startsWith("SyntaxError: ") ? message : p.message };
}

/** The game files a file imports, itself included, following relative imports. */
function importsOf(root: string, file: string): Set<string> {
  const seen = new Set<string>();
  const todo = [file];
  while (todo.length) {
    const f = todo.pop()!;
    const abs = inside(root, f);
    if (seen.has(f) || !abs || !existsSync(abs)) continue;
    seen.add(f);
    for (const imp of parseFile(readFileSync(abs, "utf8")).info?.imports ?? []) {
      if (imp.spec.startsWith(".")) todo.push(path.posix.normalize(path.posix.join(path.posix.dirname(f), imp.spec)));
    }
  }
  return seen;
}

/**
 * The `load errors:` block: each scene that did not load, with where when the page knows (or the static errors of the
 * files it imports on the lines after), then the files' other errors and the game's other load errors.
 */
function loadErrorLines(root: string, stat: GameCheck, info: Info): string[] {
  const errors = loadErrors(root, stat, info);
  return errors.length ? ["load errors:", ...errors.flat()] : [];
}

/** The load errors, each as its lines: a scene that did not load with the static errors of the files it imports, and the rest. */
function loadErrors(root: string, stat: GameCheck, info: Info): string[][] {
  const statics = staticErrors(stat);
  const placed = new Set<SourceProblem>();
  const out: string[][] = [];
  const scenes = Object.entries(info.sceneErrors);
  for (const [scene, e] of scenes) {
    const lines = [`  the scene "${scene}" did not load: ${problemLine(root, e).replace(/^(\S+:\d+(?::\d+)?) {2}/, "$1: ")}`];
    out.push(lines);
    if (e.at) {
      // the page asked the server where (sceneLoadSite): that file's error is this line
      for (const p of statics) if (where(p) === e.at) placed.add(p);
      continue;
    }
    const files = importsOf(root, scene);
    for (const p of statics) {
      if (!files.has(p.file) || placed.has(p)) continue;
      placed.add(p);
      lines.push(`    ${where(p)}  ${p.message}`);
    }
  }
  for (const p of statics) if (!placed.has(p)) out.push([`  ${where(p)}  ${p.message}`]);
  const main = info.header.main;
  for (const p of info.problems) {
    if (p.level !== "error" || scenes.some(([scene]) => p.message.startsWith(`${scene} did not load: `))) continue;
    // the main scene that did not load says so above
    if (main in info.sceneErrors && p.message.startsWith(`game.main: no scene ${main} `)) continue;
    out.push([`  ${problemLine(root, p)}`]);
  }
  return out;
}

// ---- habits ----------------------------------------------------------------------------------------------------------------

/** A warning of the run with its rule and site, when it has them (summary warnings, a test's trace). */
interface RunWarning {
  text?: string;
  rule?: string;
  at?: string;
}

const LEVELS = ["error", "warning", "info"];

/**
 * The async methods of the game's classes as Class.method, inherited ones too (Probe extends Base, whose process is
 * async: Probe.process), as the runtime async-hook warning names them. The static rule lists the site of each method
 * where it is written, or a `// habit-ok: async-hook` there silences it.
 */
function asyncMethods(root: string, files: string[]): Set<string> {
  const classes = new Map<string, { base: string | null; methods: Map<string, boolean> }>();
  for (const file of files) {
    let ast: acorn.Node;
    try {
      ast = acorn.parse(readFileSync(path.join(root, file), "utf8"), { ecmaVersion: "latest", sourceType: "module" });
    } catch {
      continue;
    }
    const visit = (n: unknown): void => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(visit);
      const node = n as acorn.Node & Record<string, any>;
      if (typeof node.type !== "string") return;
      if ((node.type === "ClassDeclaration" || node.type === "ClassExpression") && node.id?.name) {
        const methods = new Map<string, boolean>();
        for (const m of node.body.body) if (m.type === "MethodDefinition" && !m.static) methods.set(m.key.name ?? m.key.value, !!m.value.async);
        classes.set(node.id.name, { base: node.superClass?.type === "Identifier" ? node.superClass.name : null, methods });
      }
      for (const v of Object.values(node)) visit(v);
    };
    visit(ast);
  }
  const out = new Set<string>();
  for (const name of classes.keys()) {
    // the nearest class up the chain that has the method decides whether it is async
    const decided = new Set<string>();
    const chain = new Set<string>();
    for (let c: string | null = name; c && classes.has(c) && !chain.has(c); c = classes.get(c)!.base) {
      chain.add(c);
      for (const [m, isAsync] of classes.get(c)!.methods) {
        if (decided.has(m)) continue;
        decided.add(m);
        if (isAsync) out.add(`${name}.${m}`);
      }
    }
  }
  return out;
}

/**
 * The `habits:` block: the static habits (capped per rule and file), errors first, with the run's warnings that carry
 * a rule. A runtime warning at a site the static pass lists is not repeated; the runtime async-hook warning (no site)
 * goes with the static site of its Class.method, and goes away with it when a `// habit-ok` silences that site.
 * `limit` cuts the lines (check lists all).
 */
function habitLines(root: string, stat: GameCheck, runtime: RunWarning[], limit = Infinity): string[] {
  const lines: { level: string; text: string }[] = stat.habits.map((h: Habit) => ({ level: h.level, text: h.line ? `${where(h)}  ${h.rule}: ${h.message}` : `${h.rule}: ${h.message}` }));
  const sites = new Set(stat.habitSites.map((h) => `${h.rule}@${h.file}:${h.line}`));
  let hooks: Set<string> | undefined;
  const seen = new Set<string>();
  for (const w of runtime) {
    if (!w.rule) continue;
    const key = `${w.rule}@${w.at ?? w.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (w.at && sites.has(`${w.rule}@${w.at.replace(/:\d+$/, "").replace(/^(.*:\d+):\d+$/, "$1")}`)) continue;
    if (w.rule === "async-hook") {
      hooks ??= asyncMethods(root, stat.files);
      if (hooks.has(/^(\w+\.\w+) is async/.exec(w.text ?? "")?.[1] ?? "")) continue;
    }
    lines.push({ level: "warning", text: `${w.at ? w.at + "  " : ""}${w.rule}: ${w.text}` });
  }
  if (!lines.length) return [];
  lines.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));
  const out = lines.slice(0, limit).map((l) => `  ${l.level}  ${l.text}`);
  if (lines.length > limit) out.push(`  … ${lines.length - limit} more: draum check lists all`);
  return ["habits:", ...out];
}

/** Lines of the habits block other jobs than check print. */
const HABIT_LINES = 10;

// ---- console errors, camera, lights, cleanup, blocked and missing requests -----------------------------------------------

/** The page's errors nothing caught and its console.error lines, once each, less those already printed. */
function consoleErrors(logs: PageLog[], printed: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of logs) {
    if (l.type !== "error" && l.type !== "pageerror") continue;
    const line = `${l.type === "pageerror" ? "page error: " : ""}${l.text}${l.at ? `  ${l.at}` : ""}`;
    if (seen.has(line) || printed.some((p) => p && (l.text.includes(p) || p.includes(l.text)))) continue;
    seen.add(line);
    out.push(line);
  }
  return out;
}

function consoleLines(logs: PageLog[], printed: string[]): string[] {
  const lines = consoleErrors(logs, printed);
  if (!lines.length) return [];
  return ["console errors:", ...lines.slice(0, 10).map((l) => `  ${l}`), ...(lines.length > 10 ? [`  … ${lines.length - 10} more`] : [])];
}

type Summary = Awaited<ReturnType<NonNullable<Window["draum"]>["summary"]>>;

function cameraLine(c: Summary["camera"]): string {
  if (c.source === "Camera3D") return `camera: Camera3D ${c.name}${c.path ? ` (${c.path})` : ""}`;
  if (c.source === "raw") return `camera: raw ${c.type} in ${c.path ?? "tree.scene"} at ${show(c.position)}`;
  if (c.source === "tree.camera") return `camera: tree.camera = ${c.type}${c.name ? ` "${c.name}"` : ""}${c.path ? ` in ${c.path}` : ""}`;
  return `camera: none, the default camera at ${show(c.position)}`;
}

function lightsLines(l: Summary["lights"]): string[] {
  return l.raw ? [`lights: ${plural(l.raw, "raw light")} (the default light rig is off)`] : [];
}

/** What the tree cleaned up: of nodes that left, and at scene changes; nothing when it cleaned up nothing. */
function cleanupLines(c: Summary["cleanup"]): string[] {
  const left = [c.timers && plural(c.timers, "timer"), c.listeners && plural(c.listeners, "listener"), c.signals && plural(c.signals, "signal connection")].filter((x): x is string => !!x);
  const scene = [
    c.sceneTimers && plural(c.sceneTimers, "timer"),
    c.sceneObjects && `${plural(c.sceneObjects, "object")} in tree.scene`,
    c.elements && plural(c.elements, "page element"),
    c.hudRestores && `the HUD${c.hudRestores > 1 ? ` (${c.hudRestores} times)` : ""}`,
  ].filter((x): x is string => !!x);
  const parts = [left.length ? `${list(left)} when their nodes left` : "", scene.length ? `at scene changes ${list(scene)}` : ""].filter(Boolean);
  return parts.length ? [`cleaned up: ${parts.join("; ")}`] : [];
}

/**
 * Requests outside the game folder (blocked), by URL, and files the game asked for that the server does not have, by
 * game path (a status other than 404 in brackets), with how many times, over the job's pages.
 */
function requestLines(pages: Pick<PageSession, "blocked" | "missing">[]): string[] {
  const counts = (maps: Map<string, number>[]) => {
    const all = new Map<string, number>();
    for (const m of maps) for (const [k, n] of m) all.set(k, (all.get(k) ?? 0) + n);
    return [...all].map(([k, n]) => `${k} ×${n}`).join(", ");
  };
  const blocked = counts(pages.map((p) => p.blocked));
  const missing = counts(pages.map((p) => p.missing));
  return [...(blocked ? [`blocked requests (headless runs reach only the game folder): ${blocked}`] : []), ...(missing ? [`missing files: ${missing}`] : [])];
}

function perfLine(p: Summary["perf"]): string {
  return `perf: ${p.avgTickMs.toFixed(3)} ms/tick (scripts ${p.avgScriptMs.toFixed(3)}, physics ${p.avgPhysicsMs.toFixed(3)}); slowest tick ${p.maxTickMs.toFixed(2)} ms at ${p.maxTickAt.toFixed(3)} s; first tick ${p.firstTickMs.toFixed(1)} ms (warm-up, not counted); ${plural(p.nodes, "node")}, ${plural(p.bodies, "body", "bodies")}${p.instances ? `, ${plural(p.instances, "instance")}` : ""}`;
}

function framesLine(f: FrameSummary): string {
  return `frames: ${f.frames} drawn at ${f.width}×${f.height}, ${frameText(f)} per frame; slowest frame ${f.maxMs.toFixed(2)} ms at ${f.maxAt.toFixed(3)} s; first frame ${f.firstMs.toFixed(1)} ms (compiling shaders, not counted); ${count(f.drawCalls)} draw calls and ${count(f.triangles)} triangles a frame (most ${count(f.maxDrawCalls)}, ${count(f.maxTriangles)})`;
}

// ---- input ---------------------------------------------------------------------------------------------------------------

/**
 * Tick events from the flags. Besides actions: key:<code> (held, or pressed for a moment), and presses of
 * click:<selector> (resolved in the page at its tick), pointer:x,y (view pixels: down there, then up and click when
 * the press ends) and wheel:<deltaY>.
 */
function inputEvents(spec: InputSpec | undefined, header: { tickRate: number; view: [number, number] }): InputEvent[] {
  const ev: InputEvent[] = [];
  const tick = (s: number) => Math.max(0, Math.round(s * header.tickRate));
  for (const h of spec?.hold ?? []) {
    ev.push([tick(h.from), h.action, h.strength ?? 1]);
    if (h.to !== undefined) ev.push([tick(h.to), h.action, 0]);
  }
  for (const p of spec?.press ?? []) {
    const at = tick(p.at);
    const end = Math.max(at + 1, tick(p.at + (p.for ?? 0.1)));
    const [ns, arg] = [p.action.slice(0, p.action.indexOf(":") + 1), p.action.slice(p.action.indexOf(":") + 1)];
    if (ns === "click:") ev.push([at, p.action, 0]);
    else if (ns === "wheel:") ev.push([at, "wheel:y", Number(arg)]);
    else if (ns === "pointer:") {
      const [x, y] = arg.split(",").map(Number);
      ev.push([at, "pointer:x", Math.round((x / header.view[0]) * 1e4) / 1e4], [at, "pointer:y", Math.round((y / header.view[1]) * 1e4) / 1e4], [at, "pointer:down", 0]);
      ev.push([end, "pointer:up", 0], [end, "pointer:click", 0]);
    } else ev.push([at, p.action, 1], [end, p.action, 0]);
  }
  // a stable sort: entries of one tick keep their order (a pointer's place before its button)
  return ev.sort((a, b) => a[0] - b[0]);
}

/** What is wrong with a device entry in --hold or --press (key:, pointer:, wheel:, click:), or null. */
function deviceProblem(flag: "--hold" | "--press", name: string, strength?: number): string | null {
  const ns = name.slice(0, name.indexOf(":") + 1);
  const arg = name.slice(ns.length);
  if (ns === "key:") {
    if (!isKeyCode(arg)) return `${flag} ${name}: "${arg}" is not a KeyboardEvent code (${KEY_CODE_EXAMPLES})`;
    if (strength !== undefined && strength !== 1) return `${flag} ${name}: a key is held or not; leave out the *strength`;
    return null;
  }
  if (flag === "--hold") return `--hold ${name}: ${ns} is for --press (a click, a press of the pointer, a turn of the wheel)`;
  if (ns === "pointer:" && !/^\d+(\.\d+)?,\d+(\.\d+)?$/.test(arg)) return `--press ${name}: pointer takes x,y in view pixels (like pointer:400,300)`;
  if (ns === "wheel:" && !Number.isFinite(Number(arg))) return `--press ${name}: wheel takes deltaY in pixels (like wheel:120 or wheel:-120)`;
  if (ns === "click:" && !arg.trim()) return `--press ${name}: click takes a CSS selector (like click:#start)`;
  return null;
}

function describeInput(spec: InputSpec | undefined): string {
  const parts: string[] = [];
  for (const h of spec?.hold ?? []) parts.push(`${h.action}${h.strength !== undefined && h.strength !== 1 ? ` ×${h.strength}` : ""} held ${num(h.from)}${h.to !== undefined ? `–${num(h.to)}` : "+"} s`);
  for (const p of spec?.press ?? []) parts.push(`${p.action} pressed at ${num(p.at)} s`);
  return parts.join(", ");
}

/** A recording file, or `note:<n>`: the recording pinned to a note from the dev page. */
function recordingFile(spec: string, root: string, cwd: string): string {
  const m = spec.match(/^note:(\d+)$/);
  if (!m) return path.resolve(cwd, spec);
  const note = readNotes(root).find((n) => n.id === Number(m[1]));
  if (!note) throw new Error(`no note #${m[1]} (draum feedback lists them)`);
  if (!note.recording) throw new Error(`note #${m[1]} has no recording`);
  return path.join(root, note.recording);
}

/** A test's trace file: the test (its name, file and place in it), how many starts it made, and its last start's input. */
interface TestTrace {
  test: string;
  file: string;
  index: number;
  starts: number;
}

/** What --replay names: a recording, a run's trace file (its recording), or a test's trace file (the test run again). */
interface Replay {
  spec: string;
  file: string;
  rec: Recording;
  test: TestTrace | null;
}

function readReplay(spec: string, root: string, cwd: string): Replay {
  const file = recordingFile(spec, root, cwd);
  if (!existsSync(file)) throw new Error(`no file ${file}`);
  const raw = JSON.parse(readFileSync(file, "utf8")) as Recording & { recording?: Recording; test?: unknown; file?: unknown; index?: number; starts?: number };
  const rec = raw.recording ?? raw;
  if (!Array.isArray(rec.input) || typeof rec.ticks !== "number") throw new Error(`${file} is not a recording (or a run's trace file)`);
  const test = typeof raw.test === "string" && typeof raw.file === "string" ? { test: raw.test, file: raw.file, index: raw.index ?? 0, starts: raw.starts ?? 1 } : null;
  return { spec, file, rec, test };
}

/** The replay's own words for the input line. */
function replayText(r: Replay, cwd: string): string {
  return r.spec.startsWith("note:") ? `${r.spec} (${shown(r.file, cwd)})` : shown(r.file, cwd);
}

/**
 * How a replay compares with the recording it replays: the checkpoints of both up to where the replay is (and their
 * ends, when it stopped where the recording did). Null when it reached none.
 */
function verdict(recorded: Timeline | undefined, replayed: Timeline): string | null {
  if (!recorded) return "replay: no checkpoints in this recording (made before draum 0.2)";
  const [recEnd, mineEnd] = [recorded[recorded.length - 1], replayed[replayed.length - 1]];
  const mine = new Map(replayed.slice(0, -1));
  const pairs: [number, string, string][] = recorded.slice(0, -1).flatMap(([tick, h]) => (mine.has(tick) ? [[tick, h, mine.get(tick)!] as [number, string, string]] : []));
  if (recEnd && mineEnd && recEnd[0] === mineEnd[0]) pairs.push([recEnd[0], recEnd[1], mineEnd[1]]);
  if (!pairs.length) return null;
  const bad = pairs.findIndex(([, a, b]) => a !== b);
  if (bad < 0) return `replay: matches the recording (${plural(pairs.length, "checkpoint")}, last at tick ${pairs[pairs.length - 1][0]})`;
  return `replay: differs from tick ${bad ? pairs[bad - 1][0] : 0} to ${pairs[bad][0]} (the first checkpoint that differs). The game reads something the harness does not control; draum check names likely causes`;
}

interface Started {
  header: { name: string; main: string; seed: number; view: [number, number]; tickRate: number };
  input: string[];
  /** The scene that started, or the one asked for when it could not be made. */
  scene: string;
  /** False when the scene could not be made (the errors say why). */
  made: boolean;
  seed: number;
  inputText: string;
  /** Ticks a replay covers. */
  replayTicks?: number;
}

/** Starts the game in the page as a job asks: scene, seed and scripted input, or a recording replayed. */
async function startGame(page: Page, info: Info, job: Common, replay: Replay | null): Promise<Started> {
  const header = info.header as Started["header"];
  const actions = Object.keys(info.input);
  let input: InputEvent[];
  let scene = job.scene;
  let seed = job.seed;
  let inputText: string;
  let replayTicks: number | undefined;
  let replayIo: boolean | undefined;
  if (replay) {
    const rec = replay.rec;
    if (rec.tickRate !== header.tickRate) throw new Error(`the recording is at ${rec.tickRate} ticks/s and the game at ${header.tickRate}`);
    input = rec.input;
    scene ??= rec.scene;
    seed ??= rec.seed;
    replayTicks = rec.ticks;
    replayIo = rec.io;
    inputText = `replay of ${replayText(replay, job.cwd)} (${rec.input.length} input events, ${sec(rec.ticks / rec.tickRate)})`;
  } else {
    const named = [...(job.input?.hold ?? []).map((h) => ({ flag: "--hold" as const, ...h })), ...(job.input?.press ?? []).map((p) => ({ flag: "--press" as const, ...p }))];
    for (const x of named) {
      const problem = isDeviceName(x.action) ? deviceProblem(x.flag, x.action, "strength" in x ? x.strength : undefined) : null;
      if (problem) throw new Error(problem);
    }
    const unknown = named.map((x) => x.action).filter((a) => !isDeviceName(a) && !actions.includes(a));
    if (unknown.length) throw new Error(`no action ${[...new Set(unknown)].map((a) => `"${a}"`).join(", ")} in game.js input (actions: ${actions.join(", ") || "none"})`);
    input = inputEvents(job.input, header);
    inputText = describeInput(job.input) || "none";
  }
  const started = await page.evaluate((o) => window.draum!.start(o), { scene, seed, input, ticks: replayTicks, io: replayIo });
  return { header, input: actions, scene: started.scene ?? scene ?? header.main, made: started.scene !== null, seed: seed ?? header.seed, inputText, replayTicks };
}

/** The message of an error thrown in the page, without Playwright's wrapping and the stack. */
function pageMessage(e: unknown): string {
  return String((e as Error)?.message ?? e)
    .replace(/^page\.evaluate: (Error: )?/, "")
    .split("\n")[0];
}

/** A test file that did not load: the page's error, with game paths, and the file's errors from the check under it. */
function testFileError(file: string, e: unknown, stat: GameCheck): string {
  const errors = staticErrors(stat).filter((p) => p.file === file);
  return [`${file} did not load: ${gamePaths(pageMessage(e))}`, ...errors.map((p) => `  ${where(p)}  ${p.message}`)].join("\n");
}

/**
 * Runs a test of a trace again in this page, to a tick of its last start, where the game holds (the test's own t.*
 * calls stop there); to the trace's end, it runs to the test's end. Returns the input line, or the error when the test
 * is not there any more or its file does not load (with the file's errors from the check).
 */
async function replayTest(page: Page, r: Replay, tick: number, cwd: string, rate: number, root: string, stat: GameCheck): Promise<{ inputText: string; note: string | null } | { error: string }> {
  const t = r.test!;
  if (!existsSync(path.join(root, t.file))) return { error: `${t.file} is not in the game any more: the test "${t.test}" of ${shown(r.file, cwd)} cannot run again` };
  try {
    await page.evaluate((f) => window.draum!.loadTests(f), t.file);
  } catch (e) {
    return { error: testFileError(t.file, e, stat) };
  }
  // the trace was taken at the test's end, after its code past its last step
  const end = tick === r.rec.ticks;
  let res: TestResult;
  try {
    res = await page.evaluate(([name, i, stopAt]) => window.draum!.runTest(name, i, stopAt ? { stopAt } : {}), [t.test, t.index, end ? null : { start: t.starts, tick }] as const);
  } catch (e) {
    return { error: pageMessage(e) };
  }
  const at = `${sec(tick / rate)} of ${t.starts > 1 ? `start ${t.starts} of ${t.starts}` : "its start"}`;
  const inputText = `the test "${t.test}" of ${t.file} run again from ${replayText(r, cwd)}, to ${at}`;
  // where the run ended against the trace's end: the start, then the tick in it (a replay that differs may go on past it)
  const past = Math.sign(res.starts - t.starts) || Math.sign((res.recording?.ticks ?? 0) - tick);
  const note = res.stopped || (end && past === 0) ? null : `the test ${res.ok ? "passed" : `failed (${res.error})`} ${end && past > 0 ? "after" : "before"} ${at}: this is where it ended, at ${sec(res.time)} in all`;
  return { inputText, note };
}

/** The scene for a report's header: the one running, or the one asked for and that it was not made. */
function sceneText(st: Started): string {
  return st.made ? st.scene : `${st.scene} (not made: see the errors)`;
}

// ---- run -----------------------------------------------------------------------------------------------------------------

/** The run's warnings that carry no rule (the habits block has the others), the first 20 of them, with their game times. */
function warningLines(s: Summary, rest?: string): string[] {
  const warnings = s.warnings.filter((w) => !w.rule);
  if (!warnings.length) return [];
  const out = [`warnings (${warnings.length}):`];
  for (const w of warnings.slice(0, 20)) out.push(`  ${sec(w.t).padStart(9)}  ${w.text}`);
  if (warnings.length > 20) out.push(`  … ${warnings.length - 20} more${rest ? ` ${rest}` : ""}`);
  return out;
}

/**
 * Errors as a job prints them, with the console's errors next to them. The game's start in a scene that did not load
 * is left out: the load errors block lists the scene (a node's change to it stays, with who and when).
 */
function errorLines(s: Summary, logs: PageLog[], info: Info): string[] {
  const failed = Object.keys(info.sceneErrors).map((scene) => `the scene "${scene}" did not load: `);
  const errors = s.errors.filter((e) => e.node || !failed.some((f) => e.message.startsWith(f)));
  const out: string[] = [];
  if (errors.length) out.push(`errors (${errors.length}):`, ...errors.map((e) => `  ${errorLine(e)}`));
  out.push(...consoleLines(logs, s.errors.map((e) => e.message)));
  return out;
}

function formatSummary(s: Summary, opts: { trace?: string[]; frames?: boolean }, extra: { logs: PageLog[]; habits: string[]; info: Info }): string[] {
  const out: string[] = [];
  if (s.ended) out.push(`quit: ${show(s.ended.result)} at ${sec(s.ended.time)}`);
  out.push(...errorLines(s, extra.logs, extra.info));
  out.push(...warningLines(s, "in the trace file"));
  out.push(...extra.habits);
  if (s.scenes.length > 1) out.push(`scenes: ${s.scenes.map((e) => `${e.text} at ${sec(e.t)}`).join(", ")}`);
  if (s.prints.length) {
    out.push(`prints (${s.prints.length}):`);
    const shownPrints = s.prints.length > 30 ? [...s.prints.slice(0, 15), null, ...s.prints.slice(-15)] : s.prints;
    for (const p of shownPrints) out.push(p ? `  ${sec(p.t).padStart(9)}  ${p.text}` : `  … ${s.prints.length - 30} more in the trace file`);
  }
  if (s.signals.length) {
    out.push(`signals:`);
    for (const g of s.signals.slice(0, 30)) out.push(`  ${g.signal}  ×${g.count}  ${g.count > 1 ? `${sec(g.first)} – ${sec(g.last)}` : `at ${sec(g.first)}`}`);
    if (s.signals.length > 30) out.push(`  … ${s.signals.length - 30} more`);
  }
  const sounds = Object.entries(s.sounds);
  if (sounds.length) out.push(`sounds: ${sounds.map(([k, v]) => `${k} ×${v}`).join(", ")}`);
  if (s.nodes.length) out.push(`nodes at ${sec(s.time)}:`, ...nodeLines(s.nodes as NodeState[]));
  const rep = Object.entries(s.repeated);
  if (rep.length) out.push(`repeated: ${rep.map(([k, v]) => `${k} ×${v}`).join(", ")}`);
  const groups = Object.entries(s.groups);
  if (groups.length) out.push(`groups: ${groups.map(([k, v]) => `${k} ${v}`).join(", ")}`);
  const ui = Object.entries(s.ui);
  if (ui.length) out.push(`ui: ${ui.map(([k, v]) => `${k} ${show(v)}`).join(", ")}`);
  const held = Object.entries(s.held);
  if (held.length) out.push(`held at the end: ${held.map(([k, v]) => (v === 1 ? k : `${k} ${num(v)}`)).join(", ")}`);
  out.push(cameraLine(s.camera), ...lightsLines(s.lights), ...cleanupLines(s.cleanup));
  if (opts.trace?.length && s.samples.length) {
    out.push(`trace:`);
    const cols = ["t", ...opts.trace];
    const rows = s.samples.map((x) => [num(x.t), ...opts.trace!.map((e) => show(x.values[e]))]);
    const widths = cols.map((c, i) => Math.max(c.length, ...rows.map((r) => r[i].length)));
    out.push("  " + cols.map((c, i) => c.padEnd(widths[i])).join("  "));
    const shownRows = rows.length > 60 ? [...rows.slice(0, 30), null, ...rows.slice(-30)] : rows;
    for (const r of shownRows) out.push(r ? "  " + r.map((c, i) => c.padEnd(widths[i])).join("  ") : `  … ${rows.length - 60} rows in the trace file`);
  }
  out.push(perfLine(s.perf));
  const f = s.frames;
  if (f?.frames) out.push(framesLine(f));
  else if (f) out.push(`frames: only the first was drawn (${f.firstMs.toFixed(1)} ms, compiling shaders); run longer to time frames`);
  else if (opts.frames) out.push(`frames: none drawn (${s.ticks ? "WebGL is not available in the headless browser: set DRAUM_GL=swiftshader" : "no tick ran"})`);
  else out.push("render: this run drew no frames, so perf is the ticks alone (run --frames draws every frame and times it; see times the frames it draws)");
  if (s.dropped) out.push(`(the trace kept the first 20000 events; ${s.dropped} more were dropped)`);
  return out;
}

async function run(ctx: JobContext, job: Extract<Job, { kind: "run" }>): Promise<JobResult> {
  const stat = checkGame(ctx.root);
  const replay = job.replay ? readReplay(job.replay, ctx.root, job.cwd) : null;
  return ctx.renderer.session(async (page, booted, ps) => {
    if (!booted.ok) return { ok: false, text: bootFailure(booted, ctx.root, stat) };
    const info = await page.evaluate(() => window.draum!.info());
    const header = info.header;
    const started = Date.now();
    let inputText: string;
    let note: string | null = null;
    let sceneAsked: string | null = null;
    if (replay?.test) {
      const tick = job.seconds !== undefined ? Math.round(Math.min(MAX_SECONDS, job.seconds) * header.tickRate) : replay.rec.ticks;
      const r = await replayTest(page, replay, tick, job.cwd, header.tickRate, ctx.root, stat);
      if ("error" in r) return { ok: false, text: r.error };
      ({ inputText, note } = r);
    } else {
      const st = await startGame(page, info, job, replay);
      const seconds = Math.min(MAX_SECONDS, job.seconds ?? (st.replayTicks !== undefined ? st.replayTicks / st.header.tickRate : 10));
      await page.evaluate(([s, trace, every, frames]) => window.draum!.advance(s, { trace, every, frames }), [seconds, job.trace ?? [], job.every, !!job.frames] as const);
      inputText = st.inputText;
      sceneAsked = sceneText(st);
    }
    const wall = (Date.now() - started) / 1000;
    const s = await page.evaluate(() => window.draum!.summary());
    const rec = await page.evaluate(() => window.draum!.recording());
    const events = await page.evaluate(() => window.draum!.engine.tree!.trace.events);
    const traceFile = freshFile(path.join(workDir(ctx.root), "traces"), "run", "json");
    writeAtomic(traceFile, JSON.stringify({ summary: s, events, recording: rec }, null, 1) + "\n");
    if (job.json) return { ok: s.errors.length === 0, text: JSON.stringify(s, null, 2), files: [shown(traceFile, job.cwd)] };
    const head = `${header.name} · ${s.scene ?? sceneAsked ?? header.main} · seed ${s.seed} · ${sec(s.time)} (${s.ticks} ticks) in ${wall.toFixed(2)} s`;
    const lines = [head, `input: ${inputText}`];
    if (note) lines.push(note);
    if (replay) lines.push(...[verdict(replay.rec.hashes, rec.hashes!)].filter((x): x is string => !!x));
    lines.push(...loadErrorLines(ctx.root, stat, info));
    lines.push(...formatSummary(s, job, { logs: ps.logs, habits: habitLines(ctx.root, stat, s.warnings, HABIT_LINES), info }));
    lines.push(...requestLines([ps]));
    lines.push(`trace file: ${shown(traceFile, job.cwd)} (events, samples, and a recording: draum run --replay <file>)`);
    return { ok: s.errors.length === 0, text: lines.join("\n"), files: [shown(traceFile, job.cwd)] };
  }, { job: ctx });
}

// ---- see -----------------------------------------------------------------------------------------------------------------

/** Lays frames out on one image, with their times, and returns it as a PNG. */
async function strip(page: Page, frames: { png: Buffer; label: string }[], w: number, h: number): Promise<Buffer> {
  const cols = frames.length <= 3 ? frames.length : frames.length === 4 ? 2 : 3;
  const rows = Math.ceil(frames.length / cols);
  const pad = 6;
  const labelH = 22;
  const W = cols * w + (cols + 1) * pad;
  const H = rows * (h + labelH) + (rows + 1) * pad;
  const p = await page.context().newPage();
  try {
    await p.setViewportSize({ width: W, height: H });
    const cells = frames
      .map((f) => `<figure><img src="data:image/png;base64,${f.png.toString("base64")}"><figcaption>${f.label}</figcaption></figure>`)
      .join("");
    await p.setContent(
      `<!doctype html><style>html,body{margin:0;background:#15171a}main{display:grid;grid-template-columns:repeat(${cols},${w}px);gap:${pad}px;padding:${pad}px}figure{margin:0}img{display:block;width:${w}px;height:${h}px}figcaption{height:${labelH}px;line-height:${labelH}px;color:#ddd;font:13px ui-monospace,monospace;padding-left:4px}</style><main>${cells}</main>`,
    );
    await p.waitForFunction(() => [...document.images].every((i) => i.complete));
    return await p.screenshot({ type: "png", clip: { x: 0, y: 0, width: W, height: H } });
  } finally {
    await p.close();
  }
}

/** Hides or shows the game's HUD overlays (.draum-ui), so a stage shot can be taken without them (or with). */
async function setHudHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate((h) => {
    for (const el of document.querySelectorAll<HTMLElement>(".draum-ui")) el.style.visibility = h ? "hidden" : "";
  }, hidden);
}

/** The stage drawn now at a scale of the view, as a PNG; CSS animations of the HUD show their end states. With `hideHud`, the HUD overlays are hidden for the shot. */
async function shoot(page: Page, scale: number, view: [number, number], hideHud = false): Promise<Buffer> {
  // the stage at the view size fits too: the game ticks at scale 1, so pointer entries land on the pixels they do in a run
  await page.setViewportSize({ width: Math.max(Math.round(view[0] * scale), view[0], 64), height: Math.max(Math.round(view[1] * scale), view[1], 64) });
  await page.evaluate((s) => window.draum!.render(s), scale);
  if (hideHud) await setHudHidden(page, true);
  let png: Buffer;
  try {
    png = await page.locator("#stage").screenshot({ type: "png", animations: "disabled" });
  } finally {
    if (hideHud) await setHudHidden(page, false);
  }
  await page.evaluate(() => window.draum!.engine.resize(1));
  return png;
}

async function see(ctx: JobContext, job: Extract<Job, { kind: "see" }>): Promise<JobResult> {
  if (job.shader) return seeShader(ctx, job, job.shader);
  const stat = checkGame(ctx.root);
  const replay = job.replay ? readReplay(job.replay, ctx.root, job.cwd) : null;
  if (replay?.test) return seeTest(ctx, job, stat, replay);
  return ctx.renderer.session(async (page, booted, ps) => {
    if (!booted.ok) return { ok: false, text: bootFailure(booted, ctx.root, stat) };
    const info = await page.evaluate(() => window.draum!.info());
    const st = await startGame(page, info, job, replay);
    const at = job.at ?? [st.replayTicks !== undefined ? st.replayTicks / st.header.tickRate : 1];
    const times = [...new Set(at.map((t) => Math.min(MAX_SECONDS, Math.max(0, t))))].sort((a, b) => a - b);
    const scale = job.scale ?? (times.length > 1 ? 0.5 : 1);
    const [vw, vh] = st.header.view;
    const w = Math.round(vw * scale);
    const h = Math.round(vh * scale);
    if (job.camera) await page.evaluate((c) => window.draum!.setCamera(c), job.camera);
    const frames: { png: Buffer; label: string; t: number }[] = [];
    let endedAt: number | null = null;
    for (const t of times) {
      const r = await page.evaluate(([at]) => window.draum!.advanceTo(at), [t] as const);
      frames.push({ png: await shoot(page, scale, st.header.view, job.hideHud), label: `${sec(r.time)}${r.ended ? " (quit)" : ""}`, t: r.time });
      if (r.ended) {
        endedAt = r.time;
        break;
      }
    }
    const s = await page.evaluate(() => window.draum!.summary());
    const hashes = replay ? (await page.evaluate(() => window.draum!.timeline())) : null;
    // the cost of the last frame at the game's view size: drawn again, timed, the first draw kept apart
    await page.evaluate(() => window.draum!.render(1));
    const cost = await page.evaluate(() => window.draum!.frameCost(6));
    const file = job.out ? path.resolve(job.cwd, job.out) : freshFile(path.join(workDir(ctx.root), "shots"), "see", "png");
    mkdirSync(path.dirname(file), { recursive: true });
    writeAtomic(file, frames.length === 1 ? frames[0].png : await strip(page, frames, w, h));
    const lines = [`${st.header.name} · ${s.scene ?? sceneText(st)} · seed ${s.seed}${job.camera ? " · own camera" : ""}`, `input: ${st.inputText}`];
    if (replay && hashes) lines.push(...[verdict(replay.rec.hashes, hashes)].filter((x): x is string => !!x));
    lines.push(...loadErrorLines(ctx.root, stat, info));
    lines.push(`${frames.length === 1 ? "frame" : `${frames.length} frames`} at ${frames.map((f) => num(f.t)).join(", ")} s → ${shown(file, job.cwd)} (${w}×${h}${frames.length > 1 ? " each" : ""})`);
    if (endedAt !== null && frames.length < times.length) lines.push(`the game quit at ${sec(endedAt)}; later times were not drawn`);
    lines.push(...seeTail(ctx, stat, s, ps, cost, info));
    return { ok: s.errors.length === 0, text: lines.join("\n"), files: [shown(file, job.cwd)] };
  }, { job: ctx });
}

/** What see prints after its frames: errors and warnings (a broken shader or asset draws as a placeholder, and this says why), habits, the HUD, the frame cost. */
function seeTail(ctx: JobContext, stat: GameCheck, s: Summary, ps: PageSession, cost: FrameSummary | null, info: Info): string[] {
  const lines = [...errorLines(s, ps.logs, info), ...warningLines(s), ...habitLines(ctx.root, stat, s.warnings, HABIT_LINES)];
  const ui = Object.entries(s.ui);
  if (ui.length) lines.push(`ui: ${ui.map(([k, v]) => `${k} ${show(v)}`).join(", ")}`);
  if (cost?.frames) {
    lines.push(`render: ${count(cost.drawCalls)} draw calls, ${count(cost.triangles)} triangles; frame cost at ${cost.width}×${cost.height}: ${frameText(cost)}, the last frame drawn again ${cost.frames} times`);
  } else lines.push("render: no frames drawn (WebGL is not available in the headless browser: set DRAUM_GL=swiftshader)");
  lines.push(...requestLines([ps]));
  return lines;
}

/** see --replay of a test's trace: the test run again in a fresh page for each time, stopped there. */
async function seeTest(ctx: JobContext, job: Extract<Job, { kind: "see" }>, stat: GameCheck, replay: Replay): Promise<JobResult> {
  const rate = replay.rec.tickRate;
  const times = [...new Set((job.at ?? [replay.rec.ticks / rate]).map((t) => Math.min(MAX_SECONDS, Math.max(0, t))))].sort((a, b) => a - b);
  const scale = job.scale ?? (times.length > 1 ? 0.5 : 1);
  const shots: { png: Buffer; label: string; t: number }[] = [];
  let last: { lines: string[]; s: Summary; ps: PageSession; cost: FrameSummary | null; view: [number, number]; info: Info } | null = null;
  for (const t of times) {
    const res = await ctx.renderer.session(
      async (page, booted, ps) => {
        if (!booted.ok) return { error: bootFailure(booted, ctx.root, stat) };
        const info = await page.evaluate(() => window.draum!.info());
        const r = await replayTest(page, replay, Math.round(t * info.header.tickRate), job.cwd, info.header.tickRate, ctx.root, stat);
        if ("error" in r) return { error: r.error };
        if (job.camera) await page.evaluate((c) => window.draum!.setCamera(c), job.camera);
        const png = await shoot(page, scale, info.header.view, job.hideHud);
        const s = await page.evaluate(() => window.draum!.summary());
        const hashes = await page.evaluate(() => window.draum!.timeline());
        await page.evaluate(() => window.draum!.render(1));
        const cost = await page.evaluate(() => window.draum!.frameCost(6));
        const lines = [`input: ${r.inputText}`, ...(r.note ? [r.note] : []), ...[verdict(replay.rec.hashes, hashes)].filter((x): x is string => !!x)];
        return { png, s, ps, cost, lines, info };
      },
      { job: ctx, spare: times.length > 1 },
    );
    if (res.error !== undefined) return { ok: false, text: res.error };
    shots.push({ png: res.png, label: sec(res.s.time), t: res.s.time });
    last = { lines: res.lines, s: res.s, ps: res.ps, cost: res.cost, view: res.info.header.view as [number, number], info: res.info };
  }
  const { s, view } = last!;
  const [w, h] = [Math.round(view[0] * scale), Math.round(view[1] * scale)];
  const file = job.out ? path.resolve(job.cwd, job.out) : freshFile(path.join(workDir(ctx.root), "shots"), "see", "png");
  mkdirSync(path.dirname(file), { recursive: true });
  const image = shots.length === 1 ? shots[0].png : await ctx.renderer.session((page) => strip(page, shots, w, h), { job: ctx });
  writeAtomic(file, image);
  const lines = [`${last!.info.header.name} · ${s.scene} · seed ${s.seed}${job.camera ? " · own camera" : ""}`, ...last!.lines, ...loadErrorLines(ctx.root, stat, last!.info)];
  lines.push(`${shots.length === 1 ? "frame" : `${shots.length} frames`} at ${shots.map((f) => num(f.t)).join(", ")} s → ${shown(file, job.cwd)} (${w}×${h}${shots.length > 1 ? " each" : ""})`);
  lines.push(...seeTail(ctx, stat, s, last!.ps, last!.cost, last!.info));
  return { ok: s.errors.length === 0, text: lines.join("\n"), files: [shown(file, job.cwd)] };
}

// ---- tree and inspect ----------------------------------------------------------------------------------------------------

/**
 * Starts the game as the job says and runs it to the job's time: the end of a replay, or 0 (ready has run); a test's
 * trace runs the test again to there.
 */
async function startAt(page: Page, ctx: JobContext, job: Common & { at?: number }, stat: GameCheck, ps: PageSession): Promise<{ s: Summary; lines: string[] } | { error: string }> {
  const replay = job.replay ? readReplay(job.replay, ctx.root, job.cwd) : null;
  const info = await page.evaluate(() => window.draum!.info());
  const header = info.header;
  const lines: string[] = [];
  let sceneAsked: string | null = null;
  if (replay?.test) {
    const tick = job.at !== undefined ? Math.round(Math.min(MAX_SECONDS, job.at) * header.tickRate) : replay.rec.ticks;
    const r = await replayTest(page, replay, tick, job.cwd, header.tickRate, ctx.root, stat);
    if ("error" in r) return { error: r.error };
    lines.push(`input: ${r.inputText}`, ...(r.note ? [r.note] : []));
  } else {
    const st = await startGame(page, info, job, replay);
    const at = Math.min(MAX_SECONDS, job.at ?? (st.replayTicks !== undefined ? st.replayTicks / st.header.tickRate : 0));
    await page.evaluate((t) => window.draum!.advanceTo(t), at);
    if (job.replay || job.input?.hold?.length || job.input?.press?.length) lines.push(`input: ${st.inputText}`);
    sceneAsked = sceneText(st);
  }
  const s = await page.evaluate(() => window.draum!.summary());
  if (replay) lines.push(...[verdict(replay.rec.hashes, await page.evaluate(() => window.draum!.timeline()))].filter((x): x is string => !!x));
  const head = `${header.name} · ${s.scene ?? sceneAsked ?? header.main} · seed ${s.seed} · at ${sec(s.time)} (${s.ticks} ticks)${s.ended ? ` · quit ${show(s.ended.result)} at ${sec(s.ended.time)}` : ""}`;
  lines.unshift(head);
  lines.push(...loadErrorLines(ctx.root, stat, info), ...errorLines(s, ps.logs, info), ...habitLines(ctx.root, stat, s.warnings, HABIT_LINES));
  return { s, lines };
}

/** Prints the tree; returns true when some node goes by a name others share (shown as Name#n). */
function treeLines(nodes: TreeNode[], depth: number, out: string[]): boolean {
  let refs = false;
  for (const n of nodes) {
    const type = n.script ? `${n.script}: ${n.type}` : n.type;
    // an unnamed node shows as its type, as in Godot's tree; Coin#3 when several go by the name
    const bits = n.name ? [`${"  ".repeat(depth)}${n.ref ?? n.name}`, type] : [`${"  ".repeat(depth)}${n.ref ?? type}`];
    if (n.ref) refs = true;
    if (n.position) bits.push(show(n.position));
    if (n.asset) bits.push(n.instances !== undefined ? `${n.asset} ×${n.instances} (${n.active} active)` : `${n.asset}${n.status && n.status !== "ok" ? ` ${n.status}` : ""}`);
    if (n.hidden) bits.push("hidden");
    bits.push(n.at ?? "made in code");
    out.push(bits.join("  "));
    if (n.children && treeLines(n.children, depth + 1, out)) refs = true;
    if (n.more) out.push(`${"  ".repeat(depth + 1)}… ${n.more} more`);
  }
  return refs;
}

async function treeJob(ctx: JobContext, job: Extract<Job, { kind: "tree" }>): Promise<JobResult> {
  const stat = checkGame(ctx.root);
  return ctx.renderer.session(async (page, booted, ps) => {
    if (!booted.ok) return { ok: false, text: bootFailure(booted, ctx.root, stat) };
    const started = await startAt(page, ctx, job, stat, ps);
    if ("error" in started) return { ok: false, text: started.error };
    const { s, lines } = started;
    const nodes = await page.evaluate(() => window.draum!.nodeTree());
    lines.push("name  type  local position  file:line:col of the node() that made it");
    const refs = treeLines(nodes, 0, lines);
    lines.push(`${s.perf.nodes} nodes in the tree${refs ? "; Name#n is the n-th node that goes by a name several share (draum inspect Name#n)" : ""}`);
    lines.push(cameraLine(s.camera), ...lightsLines(s.lights), ...cleanupLines(s.cleanup), ...requestLines([ps]));
    return { ok: s.errors.length === 0, text: lines.join("\n") };
  }, { job: ctx });
}

/** Tree refs, short: `Coin#1 … Coin#11` for a run of one name, else the first 12. */
function refList(refs: string[]): string {
  const nums = refs.map((r) => r.match(/^(.*)#(\d+)$/));
  const run = refs.length > 2 && nums.every((m, i) => m && m[1] === nums[0]![1] && Number(m[2]) === Number(nums[0]![2]) + i);
  if (run) return `${refs[0]} … ${refs[refs.length - 1]}`;
  return refs.slice(0, 12).join(", ") + (refs.length > 12 ? `, … ${refs.length - 12} more` : "");
}

/**
 * What the nodes in the tree go by (their names, or types for nodes with none), for a node that was not found. The
 * raw three.js rows and the tree.scene row are left out: inspect takes nodes only.
 */
function names(nodes: TreeNode[], out = new Set<string>()): Set<string> {
  for (const n of nodes) {
    if (n.raw) continue;
    out.add(n.name || n.type);
    if (n.children) names(n.children, out);
  }
  return out;
}

async function inspectJob(ctx: JobContext, job: Extract<Job, { kind: "inspect" }>): Promise<JobResult> {
  const stat = checkGame(ctx.root);
  return ctx.renderer.session(async (page, booted, ps) => {
    if (!booted.ok) return { ok: false, text: bootFailure(booted, ctx.root, stat) };
    const started = await startAt(page, ctx, job, stat, ps);
    if ("error" in started) return { ok: false, text: started.error };
    const { s, lines } = started;
    const found = await page.evaluate((ref) => window.draum!.describe(ref), job.node);
    const d = found.node;
    if (!d) {
      if (found.matches.length) {
        const n = found.matches.length;
        lines.push(`no node "${job.node}" at ${sec(s.time)}: "${found.base}" matches ${n} node${n > 1 ? "s" : ""} (${refList(found.matches)}; the #n is the one tree shows)`);
        return { ok: false, text: lines.join("\n") };
      }
      const known = [...names(await page.evaluate(() => window.draum!.nodeTree()))];
      lines.push(
        `no node "${job.node}" at ${sec(s.time)} (a name, a path like Level/Player or from the root /Level/Player, Name#n for the n-th of several; a node with no name goes by its type; names: ${known.slice(0, 40).join(", ")}${known.length > 40 ? ", …" : ""})`,
      );
      return { ok: false, text: lines.join("\n") };
    }
    // the inspector's other data (velocity, asset params, clips…), less what the props already show (collision is layer and mask)
    // (sites are made at and placed by; class is in the first line)
    const shownKeys = new Set(["id", "name", "path", "type", "script", "at", "sites", "placedBy", "class", "position", "local", "props", "fields", "editable", "groups", "signals", "children", "visible", "collision", ...Object.keys(d.props)]);
    lines.push(`${d.path}  ${d.script ? `${d.script}: ${d.type}` : d.type}${d.visible === false ? "  hidden" : ""}`);
    if (found.matches.length > 1) lines.push(`"${found.base}" matches ${found.matches.length} nodes; this is ${found.ref} (${refList(found.matches)}; draum tree lists them)`);
    lines.push(`made at: ${d.at ?? "in code (not by a scene)"}`);
    if (d.placedBy.length) lines.push(`placed by: ${d.placedBy.join(" > ")} (the node() calls that placed its scene, outermost first; their props win)`);
    const local = d.local as { position: unknown; rotation: unknown; scale: unknown };
    lines.push(`position ${show(local.position)} (global ${show(d.position)})  rotation ${show(local.rotation)}  scale ${show(local.scale)}`);
    const state = Object.entries(d).filter(([k]) => !shownKeys.has(k));
    if (state.length) lines.push("state:", ...state.map(([k, v]) => `  ${k} ${show(v)}`));
    const props = Object.entries(d.props);
    if (props.length) lines.push(`props (${d.type}):`, ...props.map(([k, v]) => `  ${k} ${show(v)}`));
    const fields = Object.entries((d.fields ?? {}) as Record<string, unknown>);
    if (fields.length) lines.push(`script fields (${d.script}):`, ...fields.map(([k, v]) => `  ${k} ${show(v)}`));
    lines.push(`groups: ${(d.groups as string[]).join(", ") || "none"}`);
    lines.push(`signals connected: ${d.signals.length ? d.signals.map((g) => `${g.name} (${g.handlers} handler${g.handlers > 1 ? "s" : ""})`).join(", ") : "none"}`);
    lines.push(`children: ${d.children.length ? d.children.map((c) => (c.script ? `${c.name} (${c.script}: ${c.type})` : c.name.replace(/#\d+$/, "") === c.type ? c.name : `${c.name} (${c.type})`)).join(", ") : "none"}`);
    lines.push(...requestLines([ps]));
    return { ok: s.errors.length === 0, text: lines.join("\n") };
  }, { job: ctx });
}

// ---- playtest ------------------------------------------------------------------------------------------------------------

/** One test run in its own page: its result, the page's errors and console errors, and its run's rule warnings. */
interface TestRun {
  result: TestResult;
  logs: PageLog[];
  warnings: RunWarning[];
}

async function playtest(ctx: JobContext, job: Extract<Job, { kind: "playtest" }>): Promise<JobResult> {
  let files = testFiles(ctx.root);
  // paths pick files or folders of tests; the game folder itself picks them all
  const wanted = (job.files ?? []).map((f) => {
    const rel = path.relative(ctx.root, path.resolve(job.cwd, f)).split(path.sep).join("/");
    if (rel && !inside(ctx.root, rel)) throw new Error(`${f} is not in the game folder`);
    return rel;
  });
  if (wanted.length && !wanted.includes("")) {
    files = files.filter((f) => wanted.some((w) => f === w || f.startsWith(w.replace(/\/?$/, "/"))));
    if (!files.length) return { ok: false, text: `no playtests in ${job.files!.join(", ")} (playtests are *.test.js files)` };
  }
  if (!files.length) return { ok: false, text: "no playtests (*.test.js files, e.g. playtests/level1.test.js)" };
  const stat = checkGame(ctx.root);
  const grep = job.grep ? new RegExp(job.grep, "i") : null;
  const lines: string[] = [];
  const written: string[] = [];
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  const shotsDir = path.join(workDir(ctx.root), "shots");
  const traceNames = new Set<string>();
  const pages: PageSession[] = [];
  const warnings: RunWarning[] = [];
  const game: { info?: Info } = {};
  /** Test files that did not load: their errors from the check are under them, not in the load errors. */
  const broken = new Set<string>();
  const began = Date.now();

  /**
   * Opens a fresh page for the file's tests, loads them, and runs fn there. With `next`, the job's next page boots
   * while it runs.
   */
  const inPage = <T>(file: string, next: boolean, fn: (page: Page, ps: PageSession, tests: { name: string; skip: boolean }[]) => Promise<T>) =>
    ctx.renderer.session(
      async (page, booted, ps): Promise<{ error: string } | { tests: { name: string; skip: boolean }[]; value: T }> => {
        pages.push(ps);
        if (!booted.ok) return { error: bootFailure(booted, ctx.root, stat) };
        game.info ??= await page.evaluate(() => window.draum!.info());
        await ps.expose("__draumShot", async (label: string, hideHud = false) => {
          mkdirSync(shotsDir, { recursive: true });
          const f = freshFile(shotsDir, `${path.basename(file).replace(/\.test\.m?js$/, "")}-${label.replace(/[^\w.-]+/g, "_")}`, "png");
          if (hideHud) await setHudHidden(page, true);
          let png: Buffer;
          try {
            png = await page.locator("#stage").screenshot({ type: "png", animations: "disabled" });
          } finally {
            if (hideHud) await setHudHidden(page, false);
          }
          writeAtomic(f, png);
          return shown(f, job.cwd);
        });
        let tests: { name: string; skip: boolean }[];
        try {
          tests = await page.evaluate((f) => window.draum!.loadTests(f), file);
        } catch (e) {
          broken.add(file);
          return { error: testFileError(file, e, stat) };
        }
        return { tests, value: await fn(page, ps, tests) };
      },
      { job: ctx, spare: next },
    );

  /**
   * Runs a test, with the warnings with a rule of its last start (the habits block merges them). A rejection the end of
   * the test left unhandled is a page error of the test: Chromium reports it in a task it queues once the test's last
   * microtasks have run. So the page waits two tasks of its own before it answers: the first was queued before that
   * report, the second after it.
   */
  const runIn = async (page: Page, ps: PageSession, name: string, i: number): Promise<TestRun> => {
    const { result, warnings } = await page.evaluate(async ([n, k]) => {
      const result = await window.draum!.runTest(n, k);
      // the browser's own tasks: the game's timers run on game time
      const channel = new MessageChannel();
      for (let j = 0; j < 2; j++) {
        await new Promise((resolve) => {
          channel.port1.onmessage = resolve;
          channel.port2.postMessage(null);
        });
      }
      const warnings = (window.draum!.engine.tree?.trace.events ?? []).filter((e) => e.kind === "warn" && e.rule).map((e) => ({ text: e.text, rule: e.rule, at: e.at }));
      return { result, warnings };
    }, [name, i] as const);
    return { result, logs: ps.logs, warnings };
  };

  const report = (file: string, index: number, run: TestRun) => {
    const r = run.result;
    if (r.ok) passed++;
    else failed++;
    warnings.push(...run.warnings);
    lines.push(`  ${r.ok ? "✓" : "✗"} ${r.name}  (game time ${sec(r.time)}${r.starts > 1 ? ` over ${r.starts} starts` : ""}, ${Math.round(r.ms)} ms)`);
    const traceFile = path.join(workDir(ctx.root), "traces", traceName(traceNames, file, r.name));
    writeAtomic(traceFile, JSON.stringify({ test: r.name, file, index, ok: r.ok, error: r.error, at: r.at, time: r.time, starts: r.starts, logs: r.logs, state: r.state, recording: r.recording }, null, 1) + "\n");
    written.push(shown(traceFile, job.cwd));
    if (!r.ok) {
      lines.push(`      ${r.error}`);
      if (r.at) lines.push(`      at ${r.at}`);
      if (r.state) {
        lines.push(`      nodes at ${sec(r.state.time)}:`, ...nodeLines(r.state.nodes as NodeState[]).map((l) => "    " + l));
        const rep = Object.entries(r.state.repeated);
        if (rep.length) lines.push(`        repeated: ${rep.map(([k, v]) => `${k} ×${v}`).join(", ")}`);
      }
    }
    // what the page threw outside the game's code, and console errors the test's log does not have
    const printed = [r.error ?? "", ...r.logs.filter((l) => l.level === "error").map((l) => l.text)];
    for (const l of consoleErrors(run.logs, printed)) lines.push(`    ${l.startsWith("page error: ") ? l : `console error: ${l}`}`);
    lines.push(...logLines(r.logs, shown(traceFile, job.cwd)));
    for (const s of r.shots) {
      lines.push(`      shot: ${s}`);
      written.push(s);
    }
    if (!r.ok) lines.push(`      replay: ${shown(traceFile, job.cwd)} (draum see --replay ${shown(traceFile, job.cwd)} --at <seconds> shows any moment${r.starts > 1 ? " of the last start" : ""})`);
  };

  for (const [f, file] of files.entries()) {
    lines.push(file);
    // the first page lists the file's tests and runs the first one picked; each other test runs in a page of its own.
    // Each page boots the job's next page while it runs, but the job's last page boots none: in the last file, the
    // first page boots one once it lists more than one test to run
    const lastFile = f === files.length - 1;
    const picked = (t: { name: string }) => !grep || grep.test(t.name);
    const listed = await inPage(file, !lastFile, async (page, ps, tests) => {
      if (lastFile && tests.filter((t) => !t.skip && picked(t)).length > 1) ctx.renderer.bootAhead(ctx);
      const i = tests.findIndex((t) => !t.skip && picked(t));
      return i < 0 ? null : { i, run: await runIn(page, ps, tests[i].name, i) };
    });
    if ("error" in listed) {
      failed++;
      lines.push(...listed.error.split("\n").map((l) => "  " + l));
      continue;
    }
    const chosen = listed.tests.map((t, i) => ({ ...t, i })).filter(picked);
    if (!chosen.length) lines.push(`  (no tests${grep ? ` matching /${job.grep}/` : ""})`);
    const last = chosen.filter((t) => !t.skip).at(-1);
    for (const t of chosen) {
      if (t.skip) {
        skipped++;
        lines.push(`  - ${t.name} (skipped)`);
      } else if (listed.value?.i === t.i) report(file, t.i, listed.value.run);
      else {
        const own = await inPage(file, !lastFile || t !== last, (page, ps) => runIn(page, ps, t.name, t.i));
        if ("error" in own) {
          failed++;
          lines.push(`  ✗ ${t.name}`, ...own.error.split("\n").map((l) => "      " + l));
        } else report(file, t.i, own.value);
      }
    }
  }
  const head = game.info ? loadErrorLines(ctx.root, { ...stat, problems: stat.problems.filter((p) => !broken.has(p.file)) }, game.info) : [];
  lines.unshift(...head);
  // the requests of a test's last tick: its page has left the game's document once it is back
  await ctx.renderer.returned();
  lines.push(...habitLines(ctx.root, stat, warnings, HABIT_LINES), ...requestLines(pages));
  if (passed + failed > 0) lines.push("", `each test's log and input: ${shown(path.join(workDir(ctx.root), "traces"), job.cwd)}/test-<file>-<test>.json (see --replay <file> --at <seconds> shows a moment of it)`);
  lines.push(`time: ${((Date.now() - began) / 1000).toFixed(2)} s, each test in a fresh page`);
  lines.push("", `${passed} passed${failed ? `, ${failed} failed` : ""}${skipped ? `, ${skipped} skipped` : ""}`);
  return { ok: failed === 0, text: lines.join("\n"), files: written };
}

/**
 * A test's trace file: test-<file>-<test>.json, the file's path in the game folder (playtests/ left out) and the test's
 * name as words joined by dashes. When that name is taken in this run by another test (names that differ only in case
 * or punctuation, playtests/a-b.test.js and playtests/a/b.test.js), a short hash of the file and test is added, and a
 * count after it for two tests of one file with the same name.
 */
function traceName(taken: Set<string>, file: string, test: string): string {
  const base = `test-${slug(file.replace(/^playtests\//, "").replace(/\.test\.m?js$/, ""))}-${slug(test)}`;
  let name = base;
  if (taken.has(name)) name = `${base}-${createHash("sha1").update(`${file}\0${test}`).digest("hex").slice(0, 6)}`;
  for (let i = 2, hashed = name; taken.has(name); i++) name = `${hashed}-${i}`;
  taken.add(name);
  return `${name}.json`;
}

/** A name for a file: lower case, words joined by dashes. */
function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80)
      .replace(/-+$/, "") || "test"
  );
}

/** A test's log under it: the first 15 and last 15 lines when there are more than 30. */
function logLines(logs: TestResult["logs"], file: string): string[] {
  if (!logs.length) return [];
  const line = (l: TestResult["logs"][number]) => `        ${sec(l.t).padStart(9)}  ${l.level === "warn" ? "warning: " : l.level === "error" ? "error: " : ""}${gamePaths(l.text)}`;
  const out = [`      log (${logs.length}):`];
  if (logs.length <= 30) out.push(...logs.map(line));
  else out.push(...logs.slice(0, 15).map(line), `        … ${logs.length - 30} more in ${file}`, ...logs.slice(-15).map(line));
  return out;
}

// ---- check ---------------------------------------------------------------------------------------------------------------

async function check(ctx: JobContext, job: Extract<Job, { kind: "check" }>): Promise<JobResult> {
  if (job.shader) return checkShader(ctx, job.shader);
  const stat = checkGame(ctx.root);
  // habits go in their own block
  const fileProblems = stat.problems.filter((p) => !("rule" in p));
  const top = fileProblems.length ? ["files:", ...staticProblems(fileProblems)] : [];
  const errors = stat.problems.filter((p) => p.level === "error");
  if (errors.length) {
    return { ok: false, text: [...top, ...habitLines(ctx.root, stat, []), "", `${plural(errors.length, "error")} in the files; fix these and check again`].join("\n") };
  }
  const seconds = job.seconds ?? 2;
  const main = await ctx.renderer.session(
    async (page, booted, ps) => {
      if (!booted.ok) return { failed: [...top, bootFailure(booted, ctx.root, stat)].join("\n") };
      const lines: string[] = [];
      const info = await page.evaluate(() => window.draum!.info());
      const h = info.header;
      const header = `${h.name} · ${stat.files.length} files · main ${h.main} · ${h.tickRate} ticks/s · view ${h.view[0]}×${h.view[1]}`;
      // skap checks the assets in its own browser while the game runs here
      const skap = checkAssets(ctx.root, info.assets).then(
        (checks) => ({ checks, error: null }),
        (e: Error) => ({ checks: null, error: e.message }),
      );
      const failed = loadErrors(ctx.root, stat, info);
      const ran: string[] = [];
      const runtime: RunWarning[] = [];
      let runErrors = 0;
      if (!failed.length) {
        await page.evaluate(() => window.draum!.start({}));
        await page.evaluate((s) => window.draum!.advance(s), seconds);
        await page.evaluate(() => window.draum!.render(0.25));
        const s = await page.evaluate(() => window.draum!.summary());
        runErrors = s.errors.length;
        runtime.push(...s.warnings);
        const warnings = s.warnings.filter((w) => !w.rule);
        ran.push(`ran ${sec(s.time)} of ${s.scene ?? `${h.main} (not made)`} with no input: ${s.errors.length ? plural(s.errors.length, "error") : "no errors"}, ${plural(warnings.length, "warning")}${s.ended ? `, quit ${show(s.ended.result)}` : ""}`);
        for (const e of s.errors) ran.push(`  ${errorLine(e)}`);
        for (const w of warnings.slice(0, 20)) ran.push(`  warning  ${w.text}`);
        ran.push(...consoleLines(ps.logs, s.errors.map((e) => e.message)));
      }
      // after the run, so scripts' field initializers do not take the run's random numbers
      const scenes = await page.evaluate(() => window.draum!.instanceScenes());
      if (failed.length) lines.push("load errors:", ...failed.flat());
      lines.push("scenes (each made once, nothing run):");
      for (const sc of scenes) {
        if (!sc.error) {
          lines.push(`  ok     ${sc.path}  ${sc.nodes} node${sc.nodes === 1 ? "" : "s"}`);
          continue;
        }
        // a prop error names the node() call that made the node: file:line at the start of the message
        const m = sc.error.at ? null : sc.error.message.match(/^(\S+\.m?js:\d+(?::\d+)?): ([\s\S]*)$/);
        lines.push(`  error  ${sc.path}`, `         ${sc.error.at ?? m?.[1] ?? sc.path}  ${m ? m[2] : sc.error.message}`);
      }
      const sceneErrors = scenes.filter((sc) => sc.error).length;
      lines.push(`input: ${Object.keys(info.input).join(", ") || "none"}`);
      if (info.sounds.length) lines.push(`sounds: ${info.sounds.join(", ")}`);
      if (info.autoload.length) lines.push(`autoload: ${info.autoload.join(", ")}`);
      let broken = 0;
      if (info.assets.length) {
        const { checks, error } = await skap;
        lines.push(checks ? "assets (skap check):" : `assets (as the game loaded them; skap's check did not run: ${error}):`);
        for (const [i, a] of info.assets.entries()) {
          const status = checks ? checks[i].status : a.status;
          const problems = (checks ? checks[i].problems : a.problems).filter((p) => p.level !== "note");
          if (status === "broken") broken++;
          lines.push(`  ${status.padEnd(6)} ${a.src}${Object.keys(a.params).length ? ` ${JSON.stringify(a.params)}` : ""}${a.clips.length ? `  clips: ${a.clips.join(", ")}` : ""}`);
          const first = problems.find((p) => p.level === "error") ?? problems[0];
          if (!first) continue;
          const where = "file" in first && first.file ? `${path.posix.join(path.posix.dirname(a.src), first.file)}${first.line ? `:${first.line}${first.column ? `:${first.column}` : ""}` : ""}: ` : "";
          lines.push(`         ${first.level}: ${where}${first.message}`);
          if (problems.length > 1) lines.push(`         (${problems.length - 1} more: draum skap check ${a.src})`);
        }
      }
      // every shader file, and any a scene names that is not there: built, compiled and drawn as draum check <file> does
      const shaderPaths = [...new Set([...shaderFiles(ctx.root), ...info.shaders.map((x) => x.path)])].sort();
      let brokenShaders = 0;
      if (shaderPaths.length) {
        const reports = await page.evaluate((p) => window.draum!.checkShaders(p), shaderPaths);
        lines.push("shaders:");
        for (const rep of reports) {
          const problems = mergeProblems(staticShader(ctx.root, rep.path), rep.problems);
          const status = shaderStatus(problems);
          if (status === "broken") brokenShaders++;
          const files = [...new Set(rep.uses.map((u) => u.at.replace(/:\d+:\d+$/, "")))];
          const used = files.length ? `used in ${files.join(", ")}` : "not used by a scene";
          lines.push(`  ${status.padEnd(6)} ${rep.path}${rep.kind ? `  ${rep.kind} "${rep.name}"` : ""}  ${used}`);
          const first = problems.find((p) => p.level === "error") ?? problems[0];
          if (!first) continue;
          lines.push(`         ${first.level}: ${problemAt(rep.path, first)}${first.message}`);
          if (problems.length > 1) lines.push(`         (${problems.length - 1} more: draum check ${rep.path})`);
        }
      }
      for (const p of info.problems) if (p.level !== "error") lines.push(`  ${p.level}  ${p.at ? p.at + ": " : ""}${p.message}`);
      if (!info.webgl) lines.push("WebGL is not available in the headless browser: set DRAUM_GL=swiftshader");
      lines.push(...ran);
      return { header, lines, runtime, loadErrorCount: failed.length, runErrors, broken, sceneErrors, brokenShaders, ps };
    },
    { job: ctx, spare: true },
  );
  if (main.failed !== undefined) return { ok: false, text: main.failed };
  const { loadErrorCount, runErrors, broken, sceneErrors, brokenShaders } = main;
  // the habits block comes before the repeatable line, which points at it
  const repeat = loadErrorCount ? [] : [await repeatable(ctx, seconds)];
  const ok = !loadErrorCount && !runErrors && !broken && !sceneErrors && !brokenShaders;
  const why = [
    loadErrorCount && plural(loadErrorCount, "load error"),
    sceneErrors && `${plural(sceneErrors, "scene")} that cannot be made`,
    runErrors && `${plural(runErrors, "error")} while running`,
    broken && plural(broken, "broken asset"),
    brokenShaders && plural(brokenShaders, "broken shader"),
  ];
  // the requests the page made last: it has left the game's document once it is back
  await ctx.renderer.returned();
  const text = [main.header, ...top, ...habitLines(ctx.root, stat, main.runtime), ...main.lines, ...repeat, ...requestLines([main.ps]), "", ok ? "ok" : `not ok: ${why.filter(Boolean).join(", ")}`];
  return { ok, text: text.join("\n") };
}

/** Ticks of one step of check's stepped run. */
const STEP = 7;

/** The first key whose value differs between two state maps (as hash.ts firstDiff does in the page). */
function firstDiff(a: Record<string, string>, b: Record<string, string>): string | null {
  for (const k of Object.keys(a)) if (a[k] !== b[k]) return k;
  for (const k of Object.keys(b)) if (!(k in a)) return k;
  return null;
}

/**
 * check's `repeatable:` line. The game runs twice from the start with no input: once in one go, and once in 7-tick
 * steps, each followed by a draw and a 30 ms pause of real time. Their timelines of state hashes match when nothing
 * in the game reads real time, real random numbers or input the harness does not record. When they differ, both run
 * again tick by tick to the first checkpoint that differs, and the line names the first value that differs.
 */
async function repeatable(ctx: JobContext, seconds: number): Promise<string> {
  /** Runs `ticks` ticks with fn per call: all at once, or in steps with a draw and a pause after each. */
  const drive = async <R extends { tick: number; ended?: unknown }>(page: Page, ticks: number, stepped: boolean, step: (n: number) => Promise<R>, each: (r: R) => void) => {
    for (let tick = 0; tick < ticks; ) {
      const r = await step(stepped ? Math.min(STEP, ticks - tick) : ticks - tick);
      each(r);
      if (r.ended || r.tick === tick) return;
      tick = r.tick;
      if (!stepped) continue;
      await page.evaluate(() => window.draum!.render(0.25));
      await page.waitForTimeout(30);
    }
  };
  const rateOf = (page: Page) => page.evaluate(() => window.draum!.info().header.tickRate);
  const timeline = (stepped: boolean) =>
    ctx.renderer.session(
      async (page) => {
        const rate = await rateOf(page);
        await page.evaluate(() => window.draum!.start({}));
        const ticks = Math.round(Math.max(seconds, 2) * rate);
        await drive(page, ticks, stepped, (n) => page.evaluate((s) => window.draum!.advance(s), n / rate), () => undefined);
        return page.evaluate(() => window.draum!.timeline());
      },
      { job: ctx, spare: true },
    );
  const a = await timeline(false);
  const b = await timeline(true);
  const bad = a.findIndex(([tick, h], i) => b[i]?.[0] !== tick || b[i][1] !== h);
  if (bad < 0 && a.length === b.length) return `repeatable: yes (${a[a.length - 1][0]} ticks, run in one go and in 7-tick steps with draws and pauses between)`;
  const at = bad < 0 ? a.length : bad;
  const from = at > 0 ? a[at - 1][0] : 0;
  const to = (a[at] ?? b[at])[0];
  type Steps = Awaited<ReturnType<NonNullable<Window["draum"]>["stepHashes"]>>;
  const lockstep = (stepped: boolean) =>
    ctx.renderer.session(
      async (page) => {
        await page.evaluate(() => window.draum!.start({}));
        const out: { steps: Steps["steps"]; end: Steps["end"] } = { steps: [], end: {} };
        await drive(page, to, stepped, (n) => page.evaluate(([k, f]) => window.draum!.stepHashes(k, f), [n, from + 1] as const), (r) => {
          out.steps.push(...r.steps);
          out.end = r.end;
        });
        return out;
      },
      { job: ctx, spare: true },
    );
  const one = await lockstep(false);
  const steps = await lockstep(true);
  const tail = "Something reads real time, real random numbers or input that is not recorded; the habits above name likely causes";
  const named = (tick: number, x: Record<string, string>, y: Record<string, string>) => {
    const key = firstDiff(x, y);
    return key ? `repeatable: no: at tick ${tick} ${key} is ${x[key] ?? "missing"} in one go and ${y[key] ?? "missing"} in steps. ${tail}` : null;
  };
  const i = one.steps.findIndex((s, k) => steps.steps[k] && s.hash !== steps.steps[k].hash);
  const first = i >= 0 && one.steps[i].snap && steps.steps[i].snap ? named(one.steps[i].tick, one.steps[i].snap!, steps.steps[i].snap!) : null;
  return first ?? named(to, one.end, steps.end) ?? `repeatable: no: the runs differ from tick ${from} to ${to}, and a second pair of runs did not. ${tail}`;
}

// ---- shaders ---------------------------------------------------------------------------------------------------------------

/** The static check of a shader file's problems, or none when there is no such file (the page says so). */
function staticShader(root: string, file: string): ShaderProblem[] {
  const abs = inside(root, file);
  return abs && existsSync(abs) ? checkShaderFile(root, file).problems : [];
}

/** The static check's problems (they have lines), then those the page found that it did not. */
function mergeProblems(stat: ShaderProblem[], page: ShaderProblem[]): ShaderProblem[] {
  const seen = new Set(stat.map((p) => p.message));
  return [...stat, ...page.filter((p) => !seen.has(p.message))];
}

/** `shaders/x.shader.js:4:9: ` for a problem with a line, else nothing. */
function problemAt(file: string, p: ShaderProblem): string {
  return p.line ? `${file}:${p.line}${p.column ? `:${p.column}` : ""}: ` : "";
}

function value(v: ShaderParamValue): string {
  if (Array.isArray(v)) return `(${v.map(num).join(", ")})`;
  return v === null ? "none" : typeof v === "number" ? num(v) : String(v);
}

function siteLine(u: ShaderSite): string {
  const skinned = u.parts.filter((p) => p.skinned).length;
  const named = u.parts.length <= 4 ? `parts ${u.parts.map((p) => `${p.name}${p.skinned ? " (skinned)" : ""}`).join(", ")}` : `${u.parts.length} parts${skinned ? (skinned === u.parts.length ? ", skinned" : ` (${skinned} skinned)`) : ""}`;
  const parts = u.parts.length ? `  ${named}${u.instanced ? ", instanced" : ""}` : "";
  return `${u.at} ${u.node}${u.script ? ` (${u.script}: ${u.type})` : u.node !== u.type ? ` (${u.type})` : ""}${u.src ? ` of ${u.src}` : ""}${parts}${Object.keys(u.params).length ? `  params ${JSON.stringify(u.params)}` : ""}`;
}

const chars = (n: number) => `${(n / 1024).toFixed(1)} KB`;

/** `draum check shaders/x.shader.js`: one shader in full, as `skap check` gives an asset. */
async function checkShader(ctx: JobContext, file: string): Promise<JobResult> {
  const abs = inside(ctx.root, file);
  if (!abs) return { ok: false, text: `error: ${file} is not in the game folder` };
  const stat: ShaderSourceCheck | null = existsSync(abs) ? checkShaderFile(ctx.root, file) : null;
  // a file that does not parse cannot be imported: the static check says where
  if (stat && !stat.parsed) return { ok: false, text: [file, "status: broken", "problems:", ...stat.problems.map((p) => `  - error: ${problemAt(file, p)}${p.message}`)].join("\n") };
  return ctx.renderer.session(async (page, booted, ps) => {
    if (!booted.ok) return { ok: false, text: bootFailure(booted, ctx.root, checkGame(ctx.root)) };
    const [rep] = (await page.evaluate((p) => window.draum!.checkShaders(p), [file])) as ShaderReport[];
    const problems = mergeProblems(stat?.problems ?? [], rep.problems);
    const status = shaderStatus(problems);
    const lines = [`${rep.path}: ${rep.kind ? `${rep.kind} "${rep.name}"${rep.tags.length ? ` [${rep.tags.join(", ")}]` : ""}` : "not a shader the engine can read"}`, `status: ${status}`];
    if (rep.params.length) {
      const fromFile = rep.params.filter((p) => p.fromFile).map((p) => p.name);
      const paramsFile = `${path.posix.basename(rep.path).replace(/\.shader\.m?js$/, "")}.params.json`;
      lines.push(`params:${fromFile.length ? ` (${fromFile.join(", ")} from ${paramsFile})` : ""}`);
      const w = Math.max(...rep.params.map((p) => p.name.length));
      const sw = Math.max(...rep.params.map((p) => paramSpecText(p.spec).length));
      for (const p of rep.params) {
        const def = p.fromFile ? `  (default ${value(p.spec.default as ShaderParamValue)})` : "";
        lines.push(`  ${p.name.padEnd(w)}  ${paramSpecText(p.spec).padEnd(sw)}  ${value(p.value)}${def}`);
      }
    } else if (rep.kind) lines.push("params: none");
    if (rep.uniforms.length) lines.push(`uniforms: ${rep.uniforms.map((u) => `${u.name} ${u.type}${u.note ? ` (${u.note})` : ""}`).join(", ")}`);
    else if (rep.programs.length) lines.push("uniforms: only three's own for its material type");
    if (rep.programs.length) {
      lines.push("programs (the GLSL WebGL compiled, after three's includes; the largest when several parts share a line):");
      for (const p of rep.programs) lines.push(`  on ${p.on}: vertex ${chars(p.vertex)}, fragment ${chars(p.fragment)}`);
    }
    if (rep.builds.length) lines.push(`builds: ${rep.builds.map((b) => `${b.label} ${b.error ? "broken" : "ok"}`).join(", ")}`);
    lines.push(rep.uses.length ? "used by:" : "used by: no scene (name it in a node's props: shader on MeshInstance3D, materials on Asset or MultiMesh3D, or a ScreenEffect)");
    for (const u of rep.uses) lines.push(`  ${siteLine(u)}`);
    if (rep.preview) {
      const what = rep.kind === "screen" ? "over the test scene" : `${Math.round(rep.preview.drawn * 100)}% of the frame on a sphere`;
      lines.push(`preview: drew ${what} at 1 s, ${rep.preview.nan ? `${rep.preview.nan} NaN pixels` : "no NaN pixels"} (draum see ${rep.path} shows it)`);
    }
    lines.push(problems.length ? "problems:" : "problems: none");
    for (const p of problems) lines.push(`  - ${p.level}: ${problemAt(rep.path, p)}${p.message}`);
    lines.push(...consoleLines(ps.logs, problems.map((p) => p.message)));
    return { ok: status !== "broken", text: lines.join("\n") };
  }, { job: ctx });
}

/** `draum see shaders/x.shader.js`: the shader drawn at the times asked, on a mesh or over the test scene. */
async function seeShader(ctx: JobContext, job: Extract<Job, { kind: "see" }>, file: string): Promise<JobResult> {
  const abs = inside(ctx.root, file);
  if (!abs) return { ok: false, text: `error: ${file} is not in the game folder` };
  const stat = existsSync(abs) ? checkShaderFile(ctx.root, file).problems : [];
  return ctx.renderer.session(async (page, booted, ps) => {
    if (!booted.ok) return { ok: false, text: bootFailure(booted, ctx.root, checkGame(ctx.root)) };
    const at = job.at ?? [1];
    const scale = job.scale ?? (at.length > 1 ? 0.5 : 1);
    const r = await page.evaluate((o) => window.draum!.previewShader(o), { path: file, at, mesh: job.mesh, params: job.params, scale, camera: job.camera });
    const frames = r.frames.map((f) => ({ png: Buffer.from(f.png.replace(/^data:image\/png;base64,/, ""), "base64"), label: sec(f.t) }));
    let out: string;
    if (job.out) out = path.resolve(job.cwd, job.out);
    else out = freshFile(path.join(workDir(ctx.root), "shots"), path.posix.basename(file).replace(/\.shader\.m?js$/, ""), "png");
    mkdirSync(path.dirname(out), { recursive: true });
    writeAtomic(out, frames.length === 1 ? frames[0].png : await strip(page, frames, r.width, r.height));
    const problems = mergeProblems(stat, r.problems);
    const status = shaderStatus(problems);
    const given = [...r.given.file.filter((k) => !r.given.job.includes(k)).map((k) => `${k} from params.json`), ...r.given.job.map((k) => `${k} from --params`)];
    const values = Object.entries(r.values);
    const lines = [
      `${file} · ${r.kind ? `${r.kind} "${r.name}"` : "not a shader the engine can read"} · on ${r.on} · status ${status}`,
      ...(values.length ? [`params: ${values.map(([k, v]) => `${k}=${value(v)}`).join(" ")}${given.length ? ` (${given.join(", ")})` : ""}`] : []),
      `${frames.length === 1 ? "frame" : `${frames.length} frames`} at ${r.frames.map((f) => num(f.t)).join(", ")} s → ${shown(out, job.cwd)} (${r.width}×${r.height}${frames.length > 1 ? " each" : ""})`,
      `render: ${count(r.drawCalls)} draw call${r.drawCalls === 1 ? "" : "s"}, ${count(r.triangles)} triangles`,
    ];
    if (problems.length) lines.push("problems:", ...problems.map((p) => `  - ${p.level}: ${problemAt(file, p)}${p.message}`));
    const unknown = (job.params ? Object.keys(job.params) : []).filter((k) => !(k in r.values));
    if (unknown.length) lines.push(`--params: the shader has no ${unknown.map((k) => `"${k}"`).join(", ")} (its params: ${Object.keys(r.values).join(", ") || "none"})`);
    lines.push(`draum check ${file} checks it in full: each number param at its min and max, every scene's use, the programs`);
    return { ok: status !== "broken", text: lines.join("\n"), files: [shown(out, job.cwd)] };
  }, { job: ctx });
}
