import { Command, InvalidArgumentError, Option } from "commander";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { readNotes, updateNote } from "../node/files.js";
import { writeImport, type GlbInfo } from "../node/import-glb.js";
import { runJob, runManifest, type Job, type JobInput, type JobResult, type Mode, type Preset, type View } from "../node/jobs.js";
import { PKG_ROOT, shown, VERSION } from "../node/paths.js";
import { startServer } from "../node/server.js";
import type { ParamValue } from "../runtime/params.js";

const NAMED: Record<string, View> = {
  front: { name: "front", az: 0, el: 0, ortho: true },
  back: { name: "back", az: 180, el: 0, ortho: true },
  right: { name: "right", az: 90, el: 0, ortho: true },
  left: { name: "left", az: -90, el: 0, ortho: true },
  top: { name: "top", az: 0, el: 90, ortho: true },
  bottom: { name: "bottom", az: 0, el: -90, ortho: true },
  iso: { name: "iso", az: 35, el: 28, ortho: false },
  "iso-back": { name: "iso-back", az: 215, el: 28, ortho: false },
};
const MODES: Mode[] = ["shaded", "wire", "normals", "clay", "uv"];
const PRESETS: Preset[] = ["studio", "sun", "dark"];

function views(list: string): View[] {
  return list.split(",").map((raw) => {
    const name = raw.trim();
    const v = NAMED[name];
    if (v) return v;
    const m = name.match(/^(-?\d+(?:\.\d+)?)[/:](-?\d+(?:\.\d+)?)$/);
    if (m) return { name: `az${m[1]}/el${m[2]}`, az: Number(m[1]), el: Number(m[2]), ortho: false };
    throw new InvalidArgumentError(`unknown view "${name}": use ${Object.keys(NAMED).join(", ")} or az/el like 30/20`);
  });
}

function int(min: number, max: number) {
  return (v: string) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new InvalidArgumentError(`a whole number from ${min} to ${max}`);
    return n;
  };
}

function ratios(v: string): number[] | null {
  if (v === "none") return null;
  const list = v.split(",").map((x) => Number(x.trim()));
  if (!list.length || list.some((r, i) => !(r > 0 && r < 1) || (i > 0 && r >= list[i - 1]))) {
    throw new InvalidArgumentError(`triangle ratios between 0 and 1, largest first, like 0.5,0.2 (or none)`);
  }
  return list;
}

function setting(v: string, prev: Record<string, ParamValue> = {}) {
  const i = v.indexOf("=");
  if (i < 1) throw new InvalidArgumentError(`--set takes name=value (got "${v}")`);
  const key = v.slice(0, i);
  const raw = v.slice(i + 1);
  const value: ParamValue = raw === "true" ? true : raw === "false" ? false : raw.trim() !== "" && Number.isFinite(Number(raw)) ? Number(raw) : raw;
  return { ...prev, [key]: value };
}

interface Target {
  root: string;
  entry: string;
  abs: string;
}

function target(model: string): Target {
  const abs = path.resolve(model);
  if (!existsSync(abs) || !statSync(abs).isFile()) {
    console.error(`error: no file ${model}`);
    process.exit(2);
  }
  return { root: path.dirname(abs), entry: path.basename(abs), abs };
}

/** A running viewer whose folder holds the model: its warm Chromium renders much faster than a cold start. */
async function warmServer(abs: string): Promise<{ url: string; token: string; root: string } | null> {
  for (let dir = path.dirname(abs); ; dir = path.dirname(dir)) {
    const file = path.join(dir, ".skap", "server.json");
    if (existsSync(file)) {
      try {
        const info = JSON.parse(readFileSync(file, "utf8")) as { url: string; token: string; pid: number };
        process.kill(info.pid, 0);
        const ping = await fetch(`${info.url}/api/ping`, { headers: { "x-skap-token": info.token }, signal: AbortSignal.timeout(1500) });
        if (ping.ok) return { url: info.url, token: info.token, root: dir };
      } catch {
        /* stale: the viewer is gone */
      }
    }
    if (path.dirname(dir) === dir) return null;
  }
}

async function run(model: string, job: JobInput): Promise<never> {
  const t = target(model);
  let result: JobResult;
  const warm = process.env.SKAP_NO_WARM ? null : await warmServer(t.abs);
  if (warm) {
    const entry = path.relative(warm.root, t.abs).split(path.sep).join("/");
    const res = await fetch(`${warm.url}/api/job`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-skap-token": warm.token },
      body: JSON.stringify({ ...job, entry, cwd: process.cwd() }),
    });
    result = res.ok ? ((await res.json()) as JobResult) : { ok: false, text: `error: the viewer refused the job (${res.status})` };
  } else {
    const server = await startServer({ root: t.root, entry: t.entry });
    try {
      result = await runJob({ renderer: server.renderer, root: t.root, nextGen: server.nextGen }, { ...job, entry: t.entry, cwd: process.cwd() } as Job);
    } catch (e) {
      result = { ok: false, text: `error: ${(e as Error).message}` };
    } finally {
      await server.close();
    }
  }
  (result.ok ? process.stdout : process.stderr).write(result.text + "\n");
  process.exit(result.ok ? 0 : 1);
}

function abs(p: string | undefined) {
  return p ? path.resolve(p) : undefined;
}

const program = new Command();
program
  .name("skap")
  .description("Game assets as plain three.js files (<name>.asset.js): render, check, animate and export them, and show them live to a person.")
  .version(VERSION)
  .showHelpAfterError();

const common = (c: Command) =>
  c
    .option("--set <name=value>", "a param value for this run (repeatable), over <asset>.params.json", setting)
    .addOption(new Option("--preset <preset>", "lighting").choices(PRESETS).default("studio"));

common(
  program
    .command("render <asset>")
    .description("render views of the asset into one PNG (axis views are orthographic)")
    .option("--views <list>", `comma-separated: ${Object.keys(NAMED).join(", ")}, or az/el like 30/20`, "iso")
    .addOption(new Option("--mode <mode>", "how surfaces are drawn (uv: a numbered checker on the UVs)").choices(MODES).default("shaded"))
    .option("--size <px>", "pixels per view", int(64, 2048), 512)
    .option("--clip <name>", "pose the asset in this clip")
    .option("--t <seconds>", "time in the clip", (v) => Number(v))
    .option("--lod <n>", "show LOD n of the header's lods", int(1, 8))
    .option("--bones", "draw the skeleton over the asset")
    .option("--out <file.png>", "where to write the PNG (default .skap/renders/<asset>.png)"),
).action((model, o) =>
  run(model, { kind: "render", views: views(o.views), mode: o.mode, size: o.size, clip: o.clip, t: o.t, lod: o.lod, bones: o.bones, out: abs(o.out), params: o.set, preset: o.preset }),
);

common(
  program
    .command("check <asset>")
    .description("check the asset (statically, its build, its quality) and list its parts, totals, budget, pivot, LODs, clips and problems"),
).action((model, o) => run(model, { kind: "check", params: o.set, preset: o.preset }));

common(
  program
    .command("export <asset>")
    .description("write GLB (metres, Y up: clips, skins, textures, LODs), a JS module (+ .d.ts), STL (mm, Z up, watertight check) or OBJ")
    .addOption(new Option("--format <format>", "file format").choices(["glb", "module", "stl", "obj"]).default("glb"))
    .option("--parts <names>", "only these named parts, comma-separated")
    .option("--lods <ratios>", "GLB LOD triangle ratios like 0.5,0.2, or none (default: the header's lods)", ratios)
    .option("--out <file>", "where to write it (default exports/<asset>.<format>)"),
).action((model, o) =>
  run(model, { kind: "export", format: o.format, parts: o.parts ? String(o.parts).split(",").map((s: string) => s.trim()).filter(Boolean) : undefined, lods: o.lods, out: abs(o.out), params: o.set, preset: o.preset }),
);

common(
  program
    .command("animate <asset>")
    .description("render a clip of the asset as a contact sheet PNG, and optionally an MP4")
    .option("--clip <name>", "the clip (default: the first)")
    .option("--view <view>", "one view, as for render", "iso")
    .option("--frames <n>", "frames in the contact sheet", int(1, 36), 12)
    .addOption(new Option("--mode <mode>", "how surfaces are drawn").choices(MODES).default("shaded"))
    .option("--size <px>", "pixels per frame", int(64, 2048), 320)
    .option("--lod <n>", "show LOD n of the header's lods", int(1, 8))
    .option("--bones", "draw the skeleton over the asset")
    .option("--video [file.mp4]", "also write an MP4 of every frame (default exports/<asset>-<clip>.mp4)")
    .option("--fps <n>", "video frame rate (default: the clip's)", int(1, 120))
    .option("--out <file.png>", "where to write the contact sheet"),
).action((model, o) => {
  const video = o.video === true ? true : abs(o.video);
  return run(model, { kind: "animate", clip: o.clip, view: views(o.view)[0], frames: o.frames, mode: o.mode, size: o.video ? Math.max(o.size, 512) : o.size, lod: o.lod, bones: o.bones, video, fps: o.fps, out: abs(o.out), params: o.set, preset: o.preset });
});

program
  .command("manifest [folder]")
  .description("check every *.asset.js under a folder, render thumbnails, and write assets.manifest.json for an engine")
  .option("--no-thumbs", "skip the thumbnails")
  .option("--size <px>", "thumbnail size", int(32, 1024), 256)
  .action(async (folder: string | undefined, o) => {
    const root = path.resolve(folder ?? ".");
    if (!existsSync(root) || !statSync(root).isDirectory()) {
      console.error(`error: no folder ${folder}`);
      process.exit(2);
    }
    const server = await startServer({ root });
    let ok = false;
    try {
      const r = await runManifest({ renderer: server.renderer, root, nextGen: server.nextGen }, { cwd: process.cwd(), thumbs: o.thumbs, size: o.size });
      console.log(r.text);
      ok = r.ok;
    } finally {
      await server.close();
    }
    process.exit(ok ? 0 : 1);
  });

program
  .command("view [path]")
  .description("start the viewer on an asset file or a folder of assets; it reloads on every save")
  .option("--port <port>", "port (the next free one is used if taken)", int(1, 65535), 3080)
  .option("--host <host>", "address to listen on; anything but loopback needs SKAP_PASSWORD", "127.0.0.1")
  .action(async (p: string | undefined, o) => {
    const abs = path.resolve(p ?? ".");
    if (!existsSync(abs)) {
      console.error(`error: no file or folder ${p}`);
      process.exit(2);
    }
    const isFile = statSync(abs).isFile();
    const root = isFile ? path.dirname(abs) : abs;
    const entry = isFile ? path.basename(abs) : undefined;
    const password = process.env.SKAP_PASSWORD || undefined;
    let server;
    for (let port = o.port; ; port++) {
      try {
        server = await startServer({ root, entry, port, host: o.host, password, watch: true, advertise: true });
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE" || port >= o.port + 20) {
          console.error(`error: ${(e as Error).message}`);
          process.exit(1);
        }
      }
    }
    const url = `${server.url}/${entry ? `?model=${encodeURIComponent(entry)}` : ""}`;
    console.log(`skap viewer: ${url}`);
    console.log(`watching ${shown(root)}; render/check/export commands on assets here use this viewer's renderer. Ctrl+C stops it.`);
    if (o.host !== "127.0.0.1" && o.host !== "localhost") console.log(`listening on ${o.host}: sign in with SKAP_PASSWORD`);
    const stop = async () => {
      await server.close();
      process.exit(0);
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  });

program
  .command("feedback <asset>")
  .description("list the person's open notes on the asset (from the viewer), or close one")
  .option("--all", "list closed notes too")
  .option("--done <n>", "close note n", int(1, 1e9))
  .option("--reopen <n>", "open note n again", int(1, 1e9))
  .option("--reply <text>", "with --done: what you changed, shown to the person")
  .action((model, o) => {
    const t = target(model);
    if (o.done || o.reopen) {
      try {
        const n = updateNote(t.root, t.entry, o.done ?? o.reopen, o.done ? { status: "done", ...(o.reply ? { reply: o.reply } : {}) } : { status: "open" });
        console.log(`note #${n.id} is ${n.status}`);
        process.exit(0);
      } catch (e) {
        console.error(`error: ${(e as Error).message}`);
        process.exit(1);
      }
    }
    const notes = readNotes(t.root, t.entry);
    const list = o.all ? notes : notes.filter((n) => n.status === "open");
    const open = notes.filter((n) => n.status === "open").length;
    if (!notes.length) {
      console.log(`${t.entry}: no notes`);
      process.exit(0);
    }
    console.log(`${t.entry}: ${open} open note(s) of ${notes.length}`);
    for (const n of list) {
      const at = n.point ? ` at (${n.point.map((x) => Math.round(x * 1000) / 1000).join(", ")}) m` : "";
      console.log(`#${n.id} [${n.status}] on "${n.part}"${at} · ${n.time}`);
      for (const line of n.text.split("\n")) console.log(`   ${line}`);
      if (n.screenshot) console.log(`   screenshot: ${shown(path.join(t.root, n.screenshot))}`);
      if (n.reply) console.log(`   reply: ${n.reply.replace(/\n/g, " ")}`);
    }
    process.exit(0);
  });

program
  .command("init [file]")
  .description("write a starter asset and tell agents in this folder how to use skap (AGENTS.md)")
  .action((file: string | undefined) => {
    const out = path.resolve(file ?? "crate.asset.js");
    if (!/\.asset\.m?js$/.test(out)) {
      console.error("error: asset files are named <name>.asset.js");
      process.exit(2);
    }
    const wrote: string[] = [];
    if (existsSync(out)) console.log(`${shown(out)} exists; left as it is`);
    else {
      const name = path.basename(out).replace(/\.asset\.m?js$/, "");
      writeFileSync(out, readFileSync(path.join(PKG_ROOT, "templates", "starter.asset.js"), "utf8").replace("name: 'Crate'", `name: ${JSON.stringify(name[0].toUpperCase() + name.slice(1))}`.replace(/"/g, "'")));
      wrote.push(shown(out));
    }
    const agents = path.join(path.dirname(out), "AGENTS.md");
    const section = readFileSync(path.join(PKG_ROOT, "templates", "AGENTS.md"), "utf8");
    if (existsSync(agents) && readFileSync(agents, "utf8").includes("skap")) console.log(`${shown(agents)} already mentions skap; left as it is`);
    else {
      if (existsSync(agents)) appendFileSync(agents, "\n" + section);
      else writeFileSync(agents, section);
      wrote.push(shown(agents));
    }
    if (wrote.length) console.log(`wrote ${wrote.join(", ")}`);
    console.log(`next: skap render ${shown(out)} --views front,right,top,iso   ·   skap view ${shown(out)}`);
  });

program
  .command("import <glb-or-folder>")
  .description("import rigged .glb files as skap assets: each gets a generated <name>.asset.js and <name>.clips.js beside it (a folder imports every .glb in it, in place)")
  .option("--out <folder>", "where to write the asset (single file only; default: the GLB's folder)")
  .option("--name <name>", "asset name (single file only; default: the file's name), the file stem is its slug")
  .option("--type <type>", "asset type (character, prop, vehicle, …)", "character")
  .action((arg: string, o) => {
    const src = path.resolve(arg);
    if (!existsSync(src)) {
      console.error(`error: no file or folder ${arg}`);
      process.exit(2);
    }
    const isDir = statSync(src).isDirectory();
    if (isDir && (o.name || o.out)) {
      console.error("error: --name and --out are for a single file; a folder imports every .glb in it, in place");
      process.exit(2);
    }
    const files = isDir
      ? readdirSync(src)
          .filter((f) => /\.glb$/i.test(f))
          .sort()
          .map((f) => path.join(src, f))
      : [src];
    if (!files.length) {
      console.error(`error: no .glb files in ${arg}`);
      process.exit(2);
    }
    if (!isDir && !/\.glb$/i.test(src)) {
      console.error("error: import takes a .glb file or a folder of them");
      process.exit(2);
    }
    let failed = 0;
    let lastAsset = "";
    for (const file of files) {
      try {
        const base = isDir ? path.basename(file, path.extname(file)) : (o.name ?? path.basename(file, path.extname(file)));
        const stemName =
          base
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "") || "imported";
        const displayName = stemName[0].toUpperCase() + stemName.slice(1);
        const outDir = isDir ? path.dirname(file) : o.out ? path.resolve(o.out) : path.dirname(file);
        const { info, files: written } = writeImport(file, outDir, displayName, stemName, o.type);
        lastAsset = written[1];
        const looping = info.clips.filter((c) => c.loop).length;
        console.log(
          `${displayName}: ${info.triangles} tris, ${info.materials} materials, ${info.textures} textures, ${info.skins} skin(s), ` +
            `${info.clips.length} clip(s)${looping ? ` (${looping} looping)` : ""}`,
        );
        for (const w of info.warnings.slice(0, 8)) console.log(`warning: ${w}`);
        if (info.warnings.length > 8) console.log(`warning: … and ${info.warnings.length - 8} more`);
        console.log(`wrote ${written.map((f) => shown(f)).join(", ")}`);
      } catch (e) {
        failed++;
        console.error(`error: ${file}: ${(e as Error).message}`);
      }
    }
    if (failed) {
      console.error(`${failed} of ${files.length} failed`);
      process.exit(1);
    }
    console.log(isDir ? `next: skap check ${shown(src)}   ·   skap view ${shown(src)}` : `next: skap check ${shown(lastAsset)}`);
    process.exit(0);
  });

await program.parseAsync();
