import { Command, InvalidArgumentError, Option } from "commander";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";
import type { CameraSpec } from "../engine/page.js";
import { PREVIEW_MESHES, SHADER_FILE } from "../engine/shader-format.js";
import { readNotes, updateNote } from "../node/files.js";
import { runJob, type InputSpec, type Job, type JobResult } from "../node/jobs.js";
import { packageDir, PKG_ROOT, shown, VERSION } from "../node/paths.js";
import { startServer } from "../node/server.js";
import { draumGuide, skillFiles } from "./guide.js";

// ---- arguments -----------------------------------------------------------------------------------------------------------

function seconds(v: string) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new InvalidArgumentError("seconds, a number from 0");
  return n;
}

function int(min: number, max: number) {
  return (v: string) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new InvalidArgumentError(`a whole number from ${min} to ${max}`);
    return n;
  };
}

function list(v: string, prev: string[] = []) {
  return [...prev, ...v.split(",").map((s) => s.trim()).filter(Boolean)];
}

/** What --hold and --press take before the time: an action, key:<code>, click:<CSS selector>, pointer:x,y, wheel:<dy>. */
const INPUT_NAME = String.raw`(click:.+?|pointer:\d+(?:\.\d+)?,\d+(?:\.\d+)?|[\w.:-]+?)`;

/** --hold action[@from[-to]][*strength]: the whole run without a time, from a time on, or a span. */
function hold(v: string, prev: InputSpec["hold"] = []) {
  const m = v.match(new RegExp(String.raw`^${INPUT_NAME}(?:@(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?)?(?:\*(\d*\.?\d+))?$`));
  if (!m) throw new InvalidArgumentError(`--hold takes action, action@from, action@from-to, with *strength if not 1 (like right@0-3, forward*0.5 or key:Space@0-2); got "${v}"`);
  const from = m[2] ? Number(m[2]) : 0;
  const to = m[3] ? Number(m[3]) : undefined;
  if (to !== undefined && to <= from) throw new InvalidArgumentError(`--hold ${v}: the span ends before it starts`);
  const strength = m[4] ? Number(m[4]) : undefined;
  if (strength !== undefined && (strength <= 0 || strength > 1)) throw new InvalidArgumentError(`--hold ${v}: strength is from 0 to 1`);
  return [...prev!, { action: m[1], from, to, strength }];
}

/** --press action@time[+seconds]: a short press (0.1 s by default). */
function press(v: string, prev: InputSpec["press"] = []) {
  const m = v.match(new RegExp(String.raw`^${INPUT_NAME}@(\d+(?:\.\d+)?)(?:\+(\d*\.?\d+))?$`));
  if (!m) throw new InvalidArgumentError(`--press takes action@time or action@time+seconds (like jump@1.5, jump@1.5+0.4, key:KeyR@1, click:#start@0.5 or pointer:400,300@1); got "${v}"`);
  return [...prev!, { action: m[1], at: Number(m[2]), for: m[3] ? Number(m[3]) : undefined }];
}

function times(v: string) {
  const out = v.split(",").map((x) => Number(x.trim()));
  if (!out.length || out.some((x) => !Number.isFinite(x) || x < 0)) throw new InvalidArgumentError(`times in seconds, comma-separated, like 0,2.5,5`);
  if (out.length > 12) throw new InvalidArgumentError("at most 12 times");
  return out;
}

function vec(s: string): [number, number, number] | null {
  const p = s.split(",").map(Number);
  return p.length === 3 && p.every(Number.isFinite) ? (p as [number, number, number]) : null;
}

/** --camera x,y,z:tx,ty,tz[:fov] */
function camera(v: string): CameraSpec {
  const [a, b, c] = v.split(":");
  const position = vec(a ?? "");
  const target = vec(b ?? "");
  const fov = c === undefined ? undefined : Number(c);
  if (!position || !target || (fov !== undefined && !(fov > 1 && fov < 179))) throw new InvalidArgumentError(`--camera takes x,y,z:tx,ty,tz or x,y,z:tx,ty,tz:fov (like 0,8,14:0,0,0); got "${v}"`);
  return { position, target, fov };
}

/** --params '{"speed": 2}': a JSON object of param values. */
function paramsJson(v: string): Record<string, unknown> {
  let o: unknown;
  try {
    o = JSON.parse(v);
  } catch (e) {
    throw new InvalidArgumentError(`--params takes a JSON object like '{"speed": 2}' (${(e as Error).message})`);
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) throw new InvalidArgumentError(`--params takes a JSON object like '{"speed": 2}'; got ${v}`);
  return o as Record<string, unknown>;
}

/** A file given on the command line, from the game folder (with / separators). */
function inGame(root: string, file: string): string {
  return path.relative(root, path.resolve(file)).split(path.sep).join("/");
}

/** --mesh: a preview mesh by name, or an asset file of the game. */
function previewMesh(root: string, v: string | undefined): string | undefined {
  if (v === undefined || (PREVIEW_MESHES as readonly string[]).includes(v)) return v;
  if (!/\.asset\.m?js$/.test(v)) fail(`--mesh takes ${PREVIEW_MESHES.join(", ")} or an asset file (assets/knight.asset.js); got "${v}"`, 2);
  const rel = inGame(root, v);
  if (rel.startsWith("..") || !existsSync(path.join(root, rel))) fail(`--mesh ${v}: no such asset file in the game folder`, 2);
  return rel;
}

/** The game folder: the one given, or the nearest folder with game.js from here (or from a file) upward. */
function gameRoot(p?: string): string {
  const start = path.resolve(p ?? ".");
  if (!existsSync(start)) fail(`no file or folder ${p}`, 2);
  for (let dir = statSync(start).isDirectory() ? start : path.dirname(start); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, "game.js"))) return dir;
    if (path.dirname(dir) === dir) break;
  }
  return fail(`no game.js in ${shown(start)} or a folder above it (draum init makes a game)`, 2);
}

function fail(message: string, code = 1): never {
  console.error(`error: ${message}`);
  process.exit(code);
}

// ---- running jobs --------------------------------------------------------------------------------------------------------

/** A running dev server for this game: its warm Chromium runs jobs without a cold start. */
async function warmServer(root: string): Promise<{ url: string; token: string } | null> {
  const file = path.join(root, ".draum", "server.json");
  if (!existsSync(file)) return null;
  try {
    const info = JSON.parse(readFileSync(file, "utf8")) as { url: string; token: string; pid: number };
    process.kill(info.pid, 0);
    const ping = await fetch(`${info.url}/api/ping`, { headers: { "x-draum-token": info.token }, signal: AbortSignal.timeout(1500) });
    const body = ping.ok ? ((await ping.json()) as { root: string }) : null;
    return body && path.resolve(body.root) === root ? { url: info.url, token: info.token } : null;
  } catch {
    return null; // stale: the dev server is gone
  }
}

async function job(root: string, j: Job): Promise<never> {
  let result: JobResult;
  const warm = process.env.DRAUM_NO_WARM ? null : await warmServer(root);
  try {
    if (warm) {
      const res = await fetch(`${warm.url}/api/job`, { method: "POST", headers: { "content-type": "application/json", "x-draum-token": warm.token }, body: JSON.stringify(j) });
      result = res.ok ? ((await res.json()) as JobResult) : { ok: false, text: `error: the dev server refused the job (${res.status}: ${(await res.text()).slice(0, 300)})` };
    } else {
      const server = await startServer({ root });
      try {
        result = await runJob({ renderer: server.renderer, root }, j);
      } finally {
        await server.close();
      }
    }
  } catch (e) {
    result = { ok: false, text: `error: ${(e as Error).message}` };
  }
  (result.ok ? process.stdout : process.stderr).write(result.text + "\n");
  process.exit(result.ok ? 0 : 1);
}

const program = new Command();
program
  .name("draum")
  .description("A game engine on three.js in Godot's shape. A game is a folder of plain JS files; these commands run it headless, show it, drive it, test it and build it.")
  .version(VERSION)
  .showHelpAfterError();

/** The options that start a game: scene, seed, scripted input or a replay. */
const starting = (c: Command) =>
  c
    .option("--scene <file>", "start this scene instead of game.main")
    .option("--seed <n>", "the random seed (default: game.seed)", int(0, 2 ** 32 - 1))
    .option("--hold <action[@from[-to]][*strength]>", "hold an action: the whole run, from a time on, or a span in seconds (repeatable)", hold)
    .option("--press <action@time[+seconds]>", "press an action for a moment, 0.1 s by default (repeatable)", press)
    .option("--replay <file|note:n>", "replay a recording (a note's from the studio as note:3, or a trace file from run or a playtest): its scene, seed and input");

const startFields = (o: Record<string, unknown>) => ({
  cwd: process.cwd(),
  scene: o.scene as string | undefined,
  seed: o.seed as number | undefined,
  input: { hold: o.hold as InputSpec["hold"], press: o.press as InputSpec["press"] },
  replay: o.replay as string | undefined,
});

starting(
  program
    .command("run [game]")
    .description("run the game headless for some seconds and report what happened: errors, prints, signals, sounds, the notable nodes, the HUD and the cost per tick")
    .option("--seconds <s>", "game time to run (default 10, or a replay's length)", seconds)
    .option("--trace <expr>", "sample a value over time: Player.position.y, @coins.length, Player.isOnFloor() (repeatable or comma-separated)", list)
    .option("--every <s>", "seconds between trace samples", seconds, 0.5)
    .option("--frames", "draw every frame (one per tick) and report frame ms (prepareRender, render CPU, GPU wait) and draw calls")
    .option("--json", "print the summary as JSON"),
).action((game, o) => job(gameRoot(game), { kind: "run", ...startFields(o), seconds: o.seconds, trace: o.trace, every: o.every, frames: o.frames, json: o.json }));

starting(
  program
    .command("see [game]")
    .description(
      "screenshots of the game at given times, the HUD included: one PNG, or a strip of frames with their times; then the draw calls and what a frame costs (prepareRender, render CPU, GPU wait). Given a shader file (see shaders/water.shader.js), draws the shader instead: a material shader on a mesh under neutral lights, a screen shader over a test scene",
    )
    .option("--at <times>", "game times in seconds, comma-separated (default 1, or the end of a replay)", times)
    .option("--camera <x,y,z:tx,ty,tz[:fov]>", "look from here at there instead of the game's camera", camera)
    .option("--scale <n>", "image size as a share of game.view (default 1 for one frame, 0.5 for a strip)", Number)
    .option("--out <file.png>", "where to write it (default .draum/shots/see-<time>.png, or <shader name>-<time>.png)")
    .option("--hide-hud", "shoot the stage without the game's HUD overlays (.draum-ui) — a clean 3D frame for QA and marketing")
    .option("--mesh <mesh>", `a shader: what to draw it on, ${PREVIEW_MESHES.join(", ")} (default sphere) or an asset file, which plays its first clip`)
    .option("--params <json>", `a shader: param values over its defaults and params.json, like '{"speed": 2}'`, paramsJson),
).action((game: string | undefined, o) => {
  if (game && SHADER_FILE.test(game)) {
    const root = gameRoot(game);
    return job(root, { kind: "see", cwd: process.cwd(), shader: inGame(root, game), at: o.at, camera: o.camera, scale: o.scale, out: o.out, mesh: previewMesh(root, o.mesh), params: o.params });
  }
  if (o.mesh !== undefined || o.params !== undefined) fail("--mesh and --params are for a shader file: draum see shaders/water.shader.js --mesh plane --params '{\"speed\": 2}'", 2);
  return job(gameRoot(game), { kind: "see", ...startFields(o), at: o.at, camera: o.camera, scale: o.scale, out: o.out, hideHud: o.hideHud });
});

starting(
  program
    .command("tree [game]")
    .description("the node tree at a moment: each node's name (Name#n when several share it, as inspect takes it), type and script, local position, and the file:line:col of the node() call that made it")
    .option("--at <s>", "game time in seconds (default 0: ready has run, nothing ticked; or the end of a replay)", seconds),
).action((game, o) => job(gameRoot(game), { kind: "tree", ...startFields(o), at: o.at }));

starting(
  program
    .command("inspect <node> [game]")
    .description("one node in full at a moment (a name, a path like Level/Player, Name#n as tree shows it; a node with no name goes by its type): where it was made and placed, transform, props, script fields, groups, signals connected, children")
    .option("--at <s>", "game time in seconds (default 0: ready has run, nothing ticked; or the end of a replay)", seconds),
).action((node: string, game, o) => job(gameRoot(game), { kind: "inspect", ...startFields(o), node, at: o.at }));

program
  .command("playtest [paths...]")
  .description("run the playtests (*.test.js) in a headless browser and report each one with what it logged; a failure shows the nodes at that moment, and each test saves its input to .draum/traces/test-<file>-<test>.json for see --replay; paths pick files or folders")
  .option("--grep <pattern>", "only tests whose name matches")
  .action((paths: string[], o) => job(gameRoot(paths[0]), { kind: "playtest", cwd: process.cwd(), files: paths, grep: o.grep }));

program
  .command("check [game]")
  .description(
    "check the game's files (syntax, imports, game.js), load it, make every scene once (a prop it gets wrong shows with its line), list input and sounds, check each asset as skap check does and each shader (built, compiled, drawn), and run it a moment to catch errors. Given a shader file (check shaders/water.shader.js), checks that shader in full: status, params, uniforms, programs, the scenes' uses, problems",
  )
  .option("--seconds <s>", "how long to run it with no input", seconds, 2)
  .action((game: string | undefined, o) => {
    if (game && SHADER_FILE.test(game)) {
      const root = gameRoot(game);
      return job(root, { kind: "check", cwd: process.cwd(), shader: inGame(root, game) });
    }
    return job(gameRoot(game), { kind: "check", cwd: process.cwd(), seconds: o.seconds });
  });

program
  .command("dev [game]")
  .description("the studio: play the game live with hot reload, pause and step it, inspect nodes, edit scenes and scripts, pin notes for the agent")
  .option("--port <port>", "port (the next free one is used if taken)", int(1, 65535), 3090)
  .option("--host <host>", "address to listen on; anything but loopback needs DRAUM_PASSWORD", "127.0.0.1")
  .action(async (game: string | undefined, o) => {
    const root = gameRoot(game);
    const password = process.env.DRAUM_PASSWORD || undefined;
    let server;
    for (let port = o.port; ; port++) {
      try {
        server = await startServer({ root, port, host: o.host, password, watch: true, advertise: true });
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE" || port >= o.port + 20) fail((e as Error).message);
      }
    }
    console.log(`draum dev: ${server.url}/`);
    console.log(`watching ${shown(root)}; run, see, playtest and check on this game use this server's browser. Ctrl+C stops it.`);
    if (o.host !== "127.0.0.1" && o.host !== "localhost") console.log(`listening on ${o.host}: sign in with DRAUM_PASSWORD`);
    const stop = async () => {
      await server.close();
      process.exit(0);
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  });

program
  .command("build [game]")
  .description("bundle the game into a static folder that plays in any browser from any web server")
  .option("--out <dir>", "where (default dist/ in the game folder)")
  .action(async (game: string | undefined, o) => {
    const root = gameRoot(game);
    const { buildGame } = await import("../node/build.js");
    try {
      const r = await buildGame(root, o.out ? path.resolve(o.out) : path.join(root, "dist"));
      console.log(r.text);
      process.exit(r.ok ? 0 : 1);
    } catch (e) {
      fail((e as Error).message);
    }
  });

program
  .command("feedback [game]")
  .description("list the person's open notes from the studio (node, game time, point, screenshot, recording), or close one")
  .option("--all", "list closed notes too")
  .option("--done <n>", "close note n", int(1, 1e9))
  .option("--reopen <n>", "open note n again", int(1, 1e9))
  .option("--reply <text>", "with --done: what you changed, shown to the person")
  .action((game: string | undefined, o) => {
    const root = gameRoot(game);
    if (o.done || o.reopen) {
      try {
        const n = updateNote(root, o.done ?? o.reopen, o.done ? { status: "done", ...(o.reply ? { reply: o.reply } : {}) } : { status: "open" });
        console.log(`note #${n.id} is ${n.status}`);
        process.exit(0);
      } catch (e) {
        fail((e as Error).message);
      }
    }
    const notes = readNotes(root);
    const shownNotes = o.all ? notes : notes.filter((n) => n.status === "open");
    if (!notes.length) {
      console.log("no notes");
      process.exit(0);
    }
    console.log(`${notes.filter((n) => n.status === "open").length} open note(s) of ${notes.length}`);
    for (const n of shownNotes) {
      const where = [n.at ? `at ${n.at.t.toFixed(2)} s (tick ${n.at.tick})` : "", n.point ? `point (${n.point.map((x) => Math.round(x * 100) / 100).join(", ")})` : ""].filter(Boolean).join(", ");
      console.log(`#${n.id} [${n.status}] on "${n.node}"${where ? ` ${where}` : ""} · ${n.time}`);
      for (const line of n.text.split("\n")) console.log(`   ${line}`);
      if (n.screenshot) console.log(`   screenshot: ${shown(path.join(root, n.screenshot))}`);
      if (n.recording) console.log(`   recording: ${shown(path.join(root, n.recording))}  (draum see --replay note:${n.id} shows the moment; run --replay note:${n.id} reports it)`);
      if (n.reply) console.log(`   reply: ${n.reply.replace(/\n/g, " ")}`);
    }
    process.exit(0);
  });

program
  .command("skap")
  .description("skap's CLI, for the game's 3D assets: draum skap render assets/chest.asset.js --views front,iso (draum skap --help)")
  .helpOption(false)
  .allowUnknownOption()
  .allowExcessArguments()
  .argument("[args...]")
  .action((args: string[]) => {
    const bin = path.join(packageDir("skap"), "bin", "skap.js");
    const child = spawn(process.execPath, [bin, ...args], { stdio: "inherit" });
    child.on("exit", (code) => process.exit(code ?? 1));
  });

program
  .command("init [dir]")
  .description("write a starter game (a player, a level, a HUD, a playtest) and tell agents in the folder how to use draum (AGENTS.md)")
  .action((dir: string | undefined) => {
    const out = path.resolve(dir ?? ".");
    mkdirSync(out, { recursive: true });
    const wrote: string[] = [];
    if (existsSync(path.join(out, "game.js"))) console.log(`${shown(path.join(out, "game.js"))} exists; the starter game was not written`);
    else {
      const starter = path.join(PKG_ROOT, "templates", "starter");
      for (const f of readdirSync(starter, { recursive: true }) as string[]) {
        const src = path.join(starter, f);
        if (statSync(src).isDirectory()) continue;
        const dst = path.join(out, f);
        if (existsSync(dst)) continue;
        mkdirSync(path.dirname(dst), { recursive: true });
        cpSync(src, dst);
        wrote.push(shown(dst));
      }
    }
    // the overview alone: its "3D assets (skap)" part points to skap's guide (draum skill --ref skap)
    const agents = path.join(out, "AGENTS.md");
    const guide = draumGuide();
    const have = existsSync(agents) ? readFileSync(agents, "utf8") : "";
    // the section is there when its heading line is
    if (have.split("\n").includes(guide.slice(0, guide.indexOf("\n")))) console.log(`${shown(agents)} already has the draum section; left as it is`);
    else {
      if (have) appendFileSync(agents, (have.endsWith("\n") ? "\n" : "\n\n") + guide);
      else writeFileSync(agents, guide);
      wrote.push(shown(agents));
    }
    if (wrote.length) console.log(`wrote ${wrote.join(", ")}`);
    const at = shown(out);
    console.log(`next: draum check ${at}   ·   draum see ${at} --at 0,2 --hold right   ·   draum dev ${at}`);
  });

/** A folder as the skill messages show it: under the home folder as ~/…, else as shown() gives it. */
function skillDirShown(dir: string): string {
  const rel = path.relative(homedir(), dir);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? `~/${rel}` : shown(dir);
}

program
  .command("skill")
  .description("the draum skill for coding agents (SKILL.md and references/): print SKILL.md or one reference, install it, or check an installed copy")
  .option("--ref <name>", "print one reference, by its file name (scripts, porting.md …)")
  .option("--install", "write the skill to ~/.claude/skills/draum (or --dir); files draum did not write are left alone")
  .option("--check", "compare the installed skill with this draum's")
  .option("--dir <path>", "the skill folder for --install and --check (default ~/.claude/skills/draum)")
  .action((o: { ref?: string; install?: boolean; check?: boolean; dir?: string }) => {
    const files = skillFiles(VERSION);
    const dir = o.dir ? path.resolve(o.dir) : path.join(homedir(), ".claude", "skills", "draum");
    const at = skillDirShown(dir);
    if (o.check) {
      if (!existsSync(path.join(dir, "SKILL.md"))) {
        console.log(`skill: not installed at ${at}; run draum skill --install`);
        process.exit(1);
      }
      for (const [file, text] of Object.entries(files)) {
        const f = path.join(dir, file);
        if (!existsSync(f) || readFileSync(f, "utf8") !== text) {
          console.log(`skill: stale: ${at}/${file} differs from this draum (${VERSION}); run draum skill --install`);
          process.exit(1);
        }
      }
      console.log(`skill: up to date (draum ${VERSION}, ${at})`);
      process.exit(0);
    }
    if (o.install) {
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        writeFileSync(path.join(dir, file), text);
      }
      console.log(`skill: installed draum ${VERSION} at ${at}: SKILL.md and ${Object.keys(files).length - 1} references`);
      process.exit(0);
    }
    if (o.ref) {
      // the overview names them as references/<file>.md: that path works too
      const bare = o.ref.replace(/^references\//, "");
      const name = bare.endsWith(".md") ? bare : `${bare}.md`;
      const text = files[`references/${name}`];
      if (text === undefined) {
        const names = Object.keys(files)
          .filter((f) => f.startsWith("references/"))
          .map((f) => path.basename(f, ".md"));
        fail(`no reference "${o.ref}" (references: ${names.join(", ")})`);
      }
      // no process.exit after the write: on a pipe it would cut the text short
      process.stdout.write(text);
      return;
    }
    process.stdout.write(files["SKILL.md"]);
  });

await program.parseAsync();
