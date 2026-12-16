import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { statusOf, type Header, type Problem, type Status } from "../runtime/header.js";
import type { ParamSpecs, ParamValue } from "../runtime/params.js";
import { assetTypes, bundleAsset } from "./bundle.js";
import { besideAsset, listModels, paramsFile, readNotes, readParams, stem, writeAtomic } from "./files.js";
import { checkGraph, inside } from "./graph.js";
import { shown } from "./paths.js";
import type { Renderer } from "./renderer.js";
import { hashSources } from "../runtime/hash.js";

export type Mode = "shaded" | "wire" | "normals" | "clay" | "uv";
export type Preset = "studio" | "sun" | "dark";
export type Format = "glb" | "module" | "stl" | "obj";
export interface View {
  name: string;
  az: number;
  el: number;
  ortho: boolean;
}

interface Common {
  /** The asset, relative to root. */
  entry: string;
  /** Values over the params file's, for this run only. */
  params?: Record<string, ParamValue>;
  preset?: Preset;
  /** Where relative paths in the output are shown from. */
  cwd: string;
}

interface Look {
  mode: Mode;
  size: number;
  /** Draw the skeletons over the model. */
  bones?: boolean;
  /** Show LOD n (1 = the first in the header's lods). */
  lod?: number;
}

export type Job =
  | (Common & Look & { kind: "render"; views: View[]; out?: string; clip?: string; t?: number })
  | (Common & { kind: "check" })
  | (Common & { kind: "export"; format: Format; out?: string; parts?: string[]; /** null: no LODs */ lods?: number[] | null })
  | (Common & Look & { kind: "animate"; clip?: string; view: View; frames: number; out?: string; /** true: exports/<asset>-<clip>.mp4 */ video?: string | true; fps?: number });

/** A job as the CLI sends it, before the entry and cwd are filled in. */
export type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "entry" | "cwd"> : never) : never;

export interface JobResult {
  ok: boolean;
  text: string;
}

export interface JobContext {
  renderer: Renderer;
  root: string;
  nextGen(): number;
}

interface ClipInfo {
  name: string;
  duration: number;
  fps: number;
  loop: boolean;
}
interface LoadInfo {
  header: Header;
  specs: ParamSpecs;
  values: Record<string, ParamValue>;
  problems: Problem[];
  clips: ClipInfo[];
  buildMs: number;
}
interface Located {
  message: string;
  file?: string;
  line?: number;
  column?: number;
}
type Answer<T> = ({ ok: true } & T) | { ok: false; error: Located; problems?: Problem[] };

interface Report {
  lines: string[];
  stats: string[];
  problems: Problem[];
  status: Status;
  triangles: number;
  meshes: number;
  drawCalls: number;
  size: string;
}

function where(e: { file?: string; line?: number; column?: number }) {
  return e.file ? `${e.file}${e.line ? `:${e.line}${e.column ? `:${e.column}` : ""}` : ""}` : "";
}

function errorText(e: Located): string {
  const at = where(e);
  return at ? `error in ${at}: ${e.message}` : `error: ${e.message}`;
}

/** The asset's errors other than the located one (which the runtime words as "build() threw: <message>"). */
function otherErrors(error: Located, problems: Problem[] = []): Problem[] {
  return problems.filter((p) => p.level === "error" && !error.message.includes(p.message) && !p.message.includes(error.message));
}

/** A failed load: the located error, then the asset's other errors, as `broken`. */
function brokenText(a: { error: Located; problems?: Problem[] }): string {
  const others = otherErrors(a.error, a.problems);
  return ["status: broken", errorText(a.error), ...others.map((p) => `error: ${p.message}`)].join("\n");
}

function problemLine(p: Problem) {
  const at = where(p);
  return `  - ${p.level}: ${at ? `${at}: ` : ""}${p.message}`;
}

function kb(n: number) {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

function fmtValue(v: ParamValue) {
  return typeof v === "number" ? String(Math.round(v * 1000) / 1000) : String(v);
}

/** Lines about the asset shared by every command: params, open notes, what it printed. */
function tail(ctx: JobContext, job: Job, info: LoadInfo): string[] {
  const out: string[] = [];
  const names = Object.keys(info.values);
  if (names.length) {
    const fromFile = existsSync(paramsFile(ctx.root, job.entry));
    out.push(`params: ${names.map((n) => `${n}=${fmtValue(info.values[n])}`).join(" ")}${fromFile ? ` (from ${path.basename(paramsFile(ctx.root, job.entry))})` : ""}`);
  }
  const open = readNotes(ctx.root, job.entry).filter((n) => n.status === "open").length;
  if (open) out.push(`open notes from the person: ${open} (skap feedback ${job.entry})`);
  const logs = ctx.renderer.takeLogs().filter((l) => !/^(warning: )?THREE\.WebGLRenderer|GPU stall|GroupMarkerNotSet/.test(l));
  if (logs.length) {
    out.push("console:");
    for (const l of logs.slice(0, 12)) out.push(`  ${l.length > 300 ? l.slice(0, 300) + "…" : l}`);
    if (logs.length > 12) out.push(`  … ${logs.length - 12} more lines`);
  }
  return out;
}

function defaultOut(ctx: JobContext, job: Job, suffix: string): string {
  return besideAsset(ctx.root, job.entry, path.join(".skap", "renders"), suffix);
}

/** The clip a command means: the one named, or the asset's first. */
function pickClip(info: LoadInfo, name: string | undefined, entry: string): string | JobResult {
  if (!info.clips.length) return { ok: false, text: `error: ${entry} has no clips (export const clips = { open: { duration: 1, animate(root, t, params) { … } } })` };
  if (!name) return info.clips[0].name;
  if (!info.clips.some((c) => c.name === name)) return { ok: false, text: `error: no clip "${name}"; clips: ${info.clips.map((c) => c.name).join(", ")}` };
  return name;
}

/** Statically checks the asset, then loads it in the page with the params file's values and the job's. */
async function open(ctx: JobContext, job: Job): Promise<{ info: LoadInfo; graph: ReturnType<typeof checkGraph> } | JobResult> {
  if (!inside(ctx.root, job.entry)) return { ok: false, text: `error: ${job.entry} is outside ${ctx.root}` };
  const graph = checkGraph(ctx.root, job.entry);
  if (graph.error) return { ok: false, text: `status: broken\n${errorText(graph.error)}` };
  ctx.renderer.takeLogs();
  const values = { ...readParams(ctx.root, job.entry), ...(job.params ?? {}) };
  const loaded = await ctx.renderer.call<Answer<LoadInfo>>("load", job.entry, ctx.nextGen(), values, { preset: job.preset });
  if (!loaded.ok) return { ok: false, text: [brokenText(loaded), ...ctx.renderer.takeLogs().map((l) => `  ${l}`)].join("\n") };
  return { info: loaded, graph };
}

/** Runs one CLI command against an asset in the renderer. */
export async function runJob(ctx: JobContext, job: Job): Promise<JobResult> {
  const fail = (text: string): JobResult => ({ ok: false, text });
  const opened = await open(ctx, job);
  if ("ok" in opened) return opened;
  const { info, graph } = opened;
  const show = (p: string) => shown(p, job.cwd);
  const look = (j: Look) => ({ size: j.size, mode: j.mode, bones: j.bones, lod: j.lod });

  switch (job.kind) {
    case "render": {
      if (job.clip) {
        const clip = pickClip(info, job.clip, job.entry);
        if (typeof clip !== "string") return clip;
      }
      const r = await ctx.renderer.call<Answer<{ png: string; width: number; height: number; lodTriangles: number | null }>>("render", job.views, { ...look(job), clip: job.clip, t: job.t });
      if (!r.ok) return fail(errorText(r.error));
      const out = job.out ?? defaultOut(ctx, job, `${job.lod ? `-lod${job.lod}` : ""}.png`);
      writeAtomic(out, Buffer.from(r.png, "base64"));
      const check = await ctx.renderer.call<Answer<{ report: Report }>>("check");
      const what = [job.views.map((v) => v.name).join(", "), job.mode === "shaded" ? "" : job.mode, job.clip ? `${job.clip} at ${job.t ?? 0} s` : "", job.lod ? `LOD${job.lod}` : "", job.bones ? "bones" : ""].filter(Boolean).join(", ");
      const lines = [`rendered ${job.entry} → ${show(out)} (${r.width}×${r.height}, ${what})`];
      if (check.ok) {
        const c = check.report;
        lines.push(`${info.header.type} "${info.header.name}": ${c.size} (x × y × z), ${c.triangles.toLocaleString("en")} tris${r.lodTriangles ? ` (LOD${job.lod}: ${r.lodTriangles.toLocaleString("en")})` : ""}, built in ${info.buildMs} ms`);
        const warnings = [...graph.problems, ...c.problems].filter((p) => p.level === "warning").length;
        lines.push(`status: ${statusOf([...graph.problems, ...c.problems])}${warnings ? ` (${warnings} warning(s): skap check ${job.entry})` : ""}`);
      }
      return { ok: true, text: [...lines, ...tail(ctx, job, info)].join("\n") };
    }
    case "check": {
      const c = await ctx.renderer.call<Answer<{ report: Report }>>("check");
      if (!c.ok) return fail(errorText(c.error));
      const r = c.report;
      const problems = [...graph.problems, ...r.problems];
      const h = info.header;
      const lines = [
        `${job.entry}: ${h.type} "${h.name}"${h.tags.length ? ` [${h.tags.join(", ")}]` : ""}, ${r.size} (x × y × z), built in ${info.buildMs} ms`,
        `status: ${statusOf(problems)}`,
        ...r.lines,
        ...r.stats,
      ];
      const shown = problems.filter((p) => p.level !== "note");
      lines.push(shown.length ? "problems:" : "problems: none");
      for (const p of shown) lines.push(problemLine(p));
      for (const p of problems.filter((p) => p.level === "note")) lines.push(`note: ${p.message}`);
      return { ok: true, text: [...lines, ...tail(ctx, job, info)].join("\n") };
    }
    case "export": {
      const base = besideAsset(ctx.root, job.entry, "exports", job.parts?.length ? "-" + job.parts.join("-") : "");
      if (job.format === "module") {
        if (job.parts?.length) return fail("error: a module export is the whole asset; --parts is for glb, stl and obj");
        let code: string;
        try {
          code = await bundleAsset(ctx.root, job.entry);
        } catch (e) {
          return fail(`error: bundling failed: ${(e as Error).message}`);
        }
        const out = job.out ?? `${base}.module.js`;
        const types = out.replace(/\.m?js$/, "") + ".d.ts";
        writeAtomic(out, code);
        writeAtomic(types, assetTypes(job.entry, info.header, info.specs, info.clips.map((c) => c.name)));
        const lines = [
          `exported ${job.entry} → ${show(out)} (${kb(code.length)}, ES module; three.js and other libraries stay imports) + ${show(types)}`,
          `use: import { create } from './${path.basename(out)}'; const a = await create({ … }); scene.add(a.root);${info.clips.length ? ` a.pose('${info.clips[0].name}', t)` : ""}`,
        ];
        return { ok: true, text: [...lines, ...tail(ctx, job, info)].join("\n") };
      }
      const e = await ctx.renderer.call<
        Answer<{ base64: string; length: number; triangles: number; meshes: number; clips?: string[]; skins?: number; textures?: number; lods?: number[]; solid?: { closed: number; meshes: number; volume: number; problems: string[] } }>
      >("exportModel", job.format, { parts: job.parts, lods: job.lods === null ? [] : job.lods });
      if (!e.ok) return fail(errorText(e.error));
      const out = job.out ?? `${base}.${job.format}`;
      writeAtomic(out, Buffer.from(e.base64, "base64"));
      const units = job.format === "glb" ? "metres, Y up" : job.format === "stl" ? "mm, Z up" : "metres, Y up";
      const extra = job.format === "glb" ? [e.clips?.length ? `clips ${e.clips.join(", ")}` : "", e.skins ? `${e.skins} skin(s)` : "", e.textures ? `${e.textures} texture(s) embedded` : ""].filter(Boolean) : [];
      const lines = [`exported ${job.entry} → ${show(out)} (${kb(e.length)}, ${e.triangles.toLocaleString("en")} tris, ${e.meshes} mesh(es), ${[units, ...extra].join(", ")})`];
      if (e.lods) lines.push(`LODs: ${e.lods.map((t, i) => `LOD${i} ${t.toLocaleString("en")}`).join(" · ")} tris (meshes named <part>_LOD0, _LOD1…)`);
      if (e.solid) {
        const s = e.solid;
        lines.push(s.closed === s.meshes ? `watertight: all ${s.meshes} mesh(es); volume ${(s.volume / 1000).toFixed(2)} cm³` : `NOT watertight: ${s.closed} of ${s.meshes} mesh(es) closed`);
        for (const p of s.problems.slice(0, 10)) lines.push(`  - ${p}`);
      }
      return { ok: true, text: [...lines, ...tail(ctx, job, info)].join("\n") };
    }
    case "animate": {
      const clip = pickClip(info, job.clip, job.entry);
      if (typeof clip !== "string") return clip;
      const s = await ctx.renderer.call<Answer<{ png: string; width: number; height: number; times: number[] }>>("sheet", clip, job.frames, job.view, look(job));
      if (!s.ok) return fail(errorText(s.error));
      const out = job.out ?? defaultOut(ctx, job, `-${clip}.png`);
      writeAtomic(out, Buffer.from(s.png, "base64"));
      const c = info.clips.find((x) => x.name === clip)!;
      const lines = [`animated ${job.entry} clip "${clip}" → ${show(out)} (${job.frames} frames over ${c.duration} s${c.loop ? ", loops" : ""}, ${job.view.name})`];
      if (info.clips.length > 1) lines.push(`clips: ${info.clips.map((x) => x.name).join(", ")}`);
      if (job.video) {
        const file = job.video === true ? besideAsset(ctx.root, job.entry, "exports", `-${clip}.mp4`) : job.video;
        const fps = job.fps ?? c.fps;
        const count = Math.max(1, Math.round(c.duration * fps));
        const video = await encode(ctx, job, clip, count, fps, file);
        if (!video.ok) return fail([...lines, video.text].join("\n"));
        lines.push(`video → ${show(file)} (${count} frames, ${fps} fps, ${job.size}×${job.size})`);
      }
      return { ok: true, text: [...lines, ...tail(ctx, job, info)].join("\n") };
    }
  }
}

/** Renders every frame of a clip and pipes it to ffmpeg (the ffmpeg-static binary, else ffmpeg on PATH) as an H.264 MP4. */
async function encode(ctx: JobContext, job: Extract<Job, { kind: "animate" }>, clip: string, count: number, fps: number, out: string): Promise<JobResult> {
  let bin = "ffmpeg";
  try {
    const mod = (await import("ffmpeg-static")) as unknown as { default: string | null };
    if (mod.default && existsSync(mod.default)) bin = mod.default;
  } catch {
    /* optional dependency not installed: ffmpeg on PATH */
  }
  mkdirSync(path.dirname(out), { recursive: true });
  const proc = spawn(bin, ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "png", "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out], {
    stdio: ["pipe", "ignore", "pipe"],
  });
  let stderr = "";
  proc.stderr.on("data", (d) => (stderr += d));
  proc.stdin.on("error", () => undefined);
  const exited = new Promise<number>((resolve) => {
    proc.on("error", () => resolve(-1));
    proc.on("close", (code) => resolve(code ?? -1));
  });
  for (let i = 0; i < count; i++) {
    const f = await ctx.renderer.call<Answer<{ png: string }>>("frame", clip, i / fps, job.view, { size: job.size, mode: job.mode, bones: job.bones, lod: job.lod });
    if (!f.ok) {
      proc.stdin.destroy();
      return { ok: false, text: errorText(f.error) };
    }
    if (!proc.stdin.write(Buffer.from(f.png, "base64"))) await new Promise((r) => proc.stdin.once("drain", r));
  }
  proc.stdin.end();
  const code = await exited;
  if (code !== 0) return { ok: false, text: `error: ffmpeg failed (${code === -1 ? "not found; install ffmpeg or the ffmpeg-static package" : `exit ${code}`})${stderr ? `: ${stderr.trim().slice(0, 400)}` : ""}` };
  return { ok: true, text: "" };
}

export interface ManifestEntry {
  path: string;
  status: Status;
  type?: string;
  name?: string;
  tags?: string[];
  problems: Problem[];
  params?: ParamSpecs;
  clips?: ClipInfo[];
  triangles?: number;
  size?: string;
  thumbnail?: string;
  /** sha256 over the asset and the files it imports, as the runtime's hashSources() computes it. */
  hash: string;
  files: string[];
}

export interface Manifest {
  skap: number;
  generated: string;
  assets: ManifestEntry[];
}

/**
 * Checks every asset under ctx.root (static, build, quality), renders a thumbnail of each that builds, and writes
 * assets.manifest.json with thumbs/ beside it.
 */
export async function runManifest(ctx: JobContext, opts: { cwd: string; thumbs: boolean; size: number }): Promise<{ ok: boolean; text: string; manifest: Manifest }> {
  const entries: ManifestEntry[] = [];
  const lines: string[] = [];
  for (const entry of listModels(ctx.root)) {
    const graph = checkGraph(ctx.root, entry);
    const files = graph.files.length ? graph.files : [entry];
    const texts = files.filter((f) => existsSync(path.join(ctx.root, f))).map((f) => ({ path: f, text: readFileSync(path.join(ctx.root, f), "utf8") }));
    const e: ManifestEntry = { path: entry, status: "broken", problems: [...graph.problems], hash: `sha256:${await hashSources(texts)}`, files };
    if (graph.header) Object.assign(e, { type: graph.header.type, name: graph.header.name, tags: graph.header.tags });
    if (graph.error) {
      e.problems.unshift({ level: "error", ...graph.error });
    } else {
      ctx.renderer.takeLogs();
      const loaded = await ctx.renderer.call<Answer<LoadInfo>>("load", entry, ctx.nextGen(), readParams(ctx.root, entry), {});
      if (!loaded.ok) {
        e.problems.unshift({ level: "error", ...loaded.error }, ...otherErrors(loaded.error, loaded.problems));
      } else {
        Object.assign(e, { params: loaded.specs, clips: loaded.clips });
        const c = await ctx.renderer.call<Answer<{ report: Report }>>("check");
        if (!c.ok) e.problems.unshift({ level: "error", ...c.error });
        else {
          // The report repeats the header's warnings and notes, which the static check already gave.
          e.problems.push(...c.report.problems.filter((p) => !e.problems.some((q) => q.level === p.level && q.message === p.message)));
          Object.assign(e, { triangles: c.report.triangles, size: c.report.size });
          if (opts.thumbs) {
            const t = await ctx.renderer.call<Answer<{ png: string }>>("thumbnail", opts.size);
            if (t.ok) {
              e.thumbnail = `thumbs/${stem(entry)}.png`;
              writeAtomic(path.join(ctx.root, e.thumbnail), Buffer.from(t.png, "base64"));
            }
          }
        }
      }
      e.status = statusOf(e.problems);
    }
    entries.push(e);
    const worst = e.problems.find((p) => p.level === "error") ?? e.problems.find((p) => p.level === "warning");
    lines.push(`${e.status.padEnd(6)} ${entry}${e.type ? `  ${e.type} "${e.name}"` : ""}${e.triangles !== undefined ? `  ${e.triangles.toLocaleString("en")} tris` : ""}${worst ? `  · ${worst.message}` : ""}`);
  }
  const manifest: Manifest = { skap: 1, generated: new Date().toISOString(), assets: entries };
  const file = path.join(ctx.root, "assets.manifest.json");
  writeAtomic(file, JSON.stringify(manifest, null, 2) + "\n");
  const count = (s: Status) => entries.filter((x) => x.status === s).length;
  lines.push(`${entries.length} asset(s): ${count("ok")} ok, ${count("warn")} warn, ${count("broken")} broken → ${shown(file, opts.cwd)}`);
  return { ok: count("broken") === 0, text: lines.join("\n"), manifest };
}
