import { execFile } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";
import { draumGuide, referenceFiles, skapGuide, skillFiles, skillMarker } from "../src/cli/guide.ts";
import { PKG_ROOT, VERSION } from "../src/node/paths.ts";

/**
 * The agent docs: the overview (templates/AGENTS.md, which init writes and SKILL.md carries), the references, and the
 * draum skill command. The code blocks that name a file are compared with that file, so the docs cannot drift from
 * the starter and the fixtures in test/fixtures/docs, and those fixtures are run through the CLI.
 */

const run = promisify(execFile);
const CLI = path.join(PKG_ROOT, "bin", "draum.js");
const ENV = { ...process.env, DRAUM_NO_WARM: "1" };
const TEMPLATES = path.join(PKG_ROOT, "templates");
const FIXTURES = path.join(PKG_ROOT, "test", "fixtures");

/** The CLI's stdout, stderr and exit code; a non-zero exit is a result here, not a throw. */
async function cli(args: string[], cwd = PKG_ROOT): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    const r = await run(process.execPath, [CLI, ...args], { cwd, env: ENV, maxBuffer: 16 << 20 });
    return { stdout: r.stdout, stderr: r.stderr, code: 0 };
  } catch (e) {
    const err = e as { stdout: string; stderr: string; code: number };
    return { stdout: err.stdout, stderr: err.stderr, code: err.code };
  }
}

interface Block {
  /** 1-based line of the opening fence. */
  line: number;
  lines: string[];
  /** The line just above the fence. */
  above: string;
}

/** The fenced code blocks of a markdown text, each with its fence's indentation taken off its lines. */
function codeBlocks(md: string): Block[] {
  const lines = md.split("\n");
  const blocks: Block[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^(\s*)```\S*\s*$/.exec(lines[i]);
    if (!open) continue;
    const indent = open[1].length;
    const body: string[] = [];
    let j = i + 1;
    for (; j < lines.length && !/^\s*```\s*$/.test(lines[j]); j++) body.push(lines[j].slice(indent));
    blocks.push({ line: i + 1, lines: body, above: i > 0 ? lines[i - 1].trim() : "" });
    i = j;
  }
  return blocks;
}

/** A code block's source file and the lines that stand for it: a `// <path>` first line, or `<!-- <path> -->` above. */
function blockSource(b: Block): { file: string; lines: string[] } | undefined {
  const first = /^\/\/ (test\/fixtures\/\S+)$/.exec(b.lines[0] ?? "");
  if (first) return { file: first[1], lines: b.lines.slice(1) };
  const above = /^<!-- (test\/fixtures\/\S+) -->$/.exec(b.above);
  if (above) return { file: above[1], lines: b.lines };
  return undefined;
}

const isElision = (l: string) => l.trim() === "// …" || l.trim() === "<!-- … -->";

/**
 * Whether a block's lines stand for a file's text. Lines that are `// …` or `<!-- … -->` stand for lines left out;
 * the parts between them are runs of the file's lines in order. With no elision at the start (or end), the first (or
 * last) part is the file's start (or end), so a block with none is the whole file. The file's lines may sit deeper
 * than the block's (an excerpt from inside a <script>), by the same number of spaces on every line.
 * Returns what does not match, or undefined.
 */
function matchFile(block: string[], text: string): string | undefined {
  const file = text.replace(/\n$/, "").split("\n");
  const parts: string[][] = [[]];
  for (const l of block) {
    if (isElision(l)) parts.push([]);
    else parts.at(-1)!.push(l);
  }
  const openStart = parts[0].length === 0;
  const openEnd = parts.at(-1)!.length === 0;
  const runs = parts.filter((p) => p.length > 0);
  if (runs.length === 0) return "the block has no lines of the file";
  const at = (run: string[], pos: number, pad: string) =>
    pos >= 0 && pos + run.length <= file.length && run.every((l, k) => file[pos + k] === (l === "" ? "" : pad + l));
  for (let indent = 0; indent <= 12; indent++) {
    const pad = " ".repeat(indent);
    let cursor = 0;
    let ok = true;
    runs.forEach((run, i) => {
      if (!ok) return;
      const last = i === runs.length - 1;
      if (i === 0 && !openStart) {
        ok = at(run, 0, pad) && (!last || openEnd || run.length === file.length);
        cursor = run.length;
        return;
      }
      if (last && !openEnd) {
        const pos = file.length - run.length;
        ok = pos >= cursor && at(run, pos, pad);
        return;
      }
      let pos = cursor;
      while (pos + run.length <= file.length && !at(run, pos, pad)) pos++;
      ok = pos + run.length <= file.length;
      cursor = pos + run.length;
    });
    if (ok) return undefined;
  }
  // name the first run that is not in the file, to point at the drift
  const missing = runs.find((run) => !file.some((_, pos) => run.every((l, k) => (file[pos + k] ?? "").trim() === l.trim())));
  return missing ? `these lines are not in the file:\n${missing.join("\n")}` : "the parts are in the file, but not in this order or not where the block says";
}

const docs = (): [string, string][] => [
  ["templates/AGENTS.md", draumGuide()],
  ...Object.entries(referenceFiles()).map(([name, text]): [string, string] => [`references/${name}`, text]),
];

/** A markdown text's parts by heading (`## ` or `### `), each without its heading line. */
function sections(md: string): Map<string, string> {
  const out = new Map<string, string>();
  let name = "";
  for (const l of md.split("\n")) {
    const h = /^#{2,3} (.+)$/.exec(l);
    if (h) {
      name = h[1];
      out.set(name, "");
    } else if (name) out.set(name, out.get(name) + l + "\n");
  }
  return out;
}

/** A fixture copied to a fresh folder, so the CLI's .draum output stays out of the repo. */
function fixtureCopy(rel: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), `draum-docs-${path.basename(rel)}-`));
  cpSync(path.join(FIXTURES, rel), dir, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) });
  return dir;
}

describe("the overview", () => {
  const guide = draumGuide();

  it("starts with the draum heading, has the skap part, and stays under 400 lines", () => {
    const lines = guide.split("\n");
    expect(lines[0]).toBe("## Games (draum)");
    // how to read a reference comes before the first part that points to one
    const read = guide.indexOf("Read it with\n`draum skill --ref <topic>`");
    expect(read).toBeGreaterThan(0);
    expect(read).toBeLessThan(guide.indexOf("\nMore: references/"));
    expect(read).toBeLessThan(guide.indexOf("references/threejs-style.md"));
    expect(lines).toContain("## 3D assets (skap)");
    expect(lines.length).toBeLessThan(400);
  });

  it("names every reference of the skill, and every name it gives is a reference", () => {
    const refs = Object.keys(skillFiles(VERSION)).filter((f) => f.startsWith("references/"));
    const named = new Set(guide.match(/references\/[\w.-]+\.md/g));
    expect([...named].sort()).toEqual([...refs].sort());
  });

  it("shows the starter in its quick start, apart from // … lines", () => {
    const start = guide.indexOf("\n### Quick start\n");
    const end = guide.indexOf("\n### ", start + 1);
    expect(start).toBeGreaterThan(0);
    const blocks = codeBlocks(guide.slice(start, end)).filter((b) => /^\/\/ [\w/.-]+\.(js|html)$/.test(b.lines[0] ?? ""));
    expect(blocks.map((b) => b.lines[0])).toEqual(["// game.js", "// scenes/main.scene.js", "// scripts/player.js", "// playtests/main.test.js"]);
    for (const b of blocks) {
      const file = path.join(TEMPLATES, "starter", b.lines[0].slice(3));
      expect({ block: b.lines[0], problem: matchFile(b.lines.slice(1), readFileSync(file, "utf8")) }).toEqual({ block: b.lines[0], problem: undefined });
    }
  });

  it("gives 10 to 16 good habits, with the framework style's API", () => {
    const habits = sections(guide)
      .get("Good habits")!
      .split("\n")
      .filter((l) => l.startsWith("- "));
    expect(habits.length).toBeGreaterThanOrEqual(10);
    expect(habits.length).toBeLessThanOrEqual(16);
    const text = habits.join("\n");
    for (const api of ["node(coin, {", "class fields", "Input.isActionPressed", "game.js", "this.$(", "this.tree.find(", "signals and groups", "Camera3D", "tree.ui", "this.after(", "this.tree.random", "draum check", "draum playtest"])
      expect({ api, found: text.includes(api) }).toEqual({ api, found: true });
  });

  it("gives each topic 2 to 6 lines before its More: line, with the main API names and key rules", () => {
    const parts = sections(guide);
    for (const [name, body] of parts) {
      if (!/^More: references\//m.test(body)) continue;
      const lines = body.split("\n").filter((l) => l.trim() && !l.startsWith("More: "));
      expect({ name, ok: lines.length >= 2 && lines.length <= 6 }).toEqual({ name, ok: true });
    }
    const wants: Record<string, string[]> = {
      "Scripts and the tree": ["this.$(", "this.tree.find(", "this.on(", "this.emit(", "this.after(", "synchronous"],
      Physics: ["does not push it", "getSlideCollision(i)", "layer: 4"],
      "Plain three.js style": ["this.add(obj)", "process(dt)", "renderer", "the loop", "makes none of them"],
      "Porting a three.js page": ["Delete the page's renderer", "process(dt)", "this.add", "this.tree.canvas"],
      "Nodes, meshes, cameras and lights": ["no Camera3D", "makes itself `tree.camera`"],
    };
    for (const [name, texts] of Object.entries(wants))
      for (const text of texts) expect({ name, text, found: parts.get(name)!.includes(text) }).toEqual({ name, text, found: true });
  });

  it("does not list IndexedDB as kept between runs: each headless run starts with it empty", async () => {
    expect(sections(guide).get("What keeps runs repeatable")).not.toMatch(/IndexedDB/);
    const dir = fixtureCopy("docs/indexeddb");
    for (let i = 0; i < 2; i++) {
      const r = await cli(["run", "--seconds", "0.1"], dir);
      expect(r.code).toBe(0);
      expect(r.stdout).toContain("databases at the start: []");
      expect(r.stdout).toContain("databases after open: [saves]");
    }
  });
});

describe("the references", () => {
  it("are the files in templates/references, and skap.md is skap's guide", () => {
    const refs = referenceFiles();
    const dir = path.join(TEMPLATES, "references");
    const sources = readdirSync(dir).filter((f) => f.endsWith(".md"));
    expect(Object.keys(refs).sort()).toEqual([...sources, "skap.md"].sort());
    for (const f of sources) expect(refs[f], f).toBe(readFileSync(path.join(dir, f), "utf8"));
    expect(refs["skap.md"]).toBe(skapGuide());
    expect(refs["skap.md"]).toContain("draum skap render");
  });

  it("show every file they name in a code block as it is, apart from // … lines", () => {
    const named: string[] = [];
    const problems: string[] = [];
    for (const [doc, text] of docs()) {
      for (const b of codeBlocks(text)) {
        const src = blockSource(b);
        if (!src) continue;
        named.push(src.file);
        const file = path.join(PKG_ROOT, src.file);
        const problem = existsSync(file) ? matchFile(src.lines, readFileSync(file, "utf8")) : "the file does not exist";
        if (problem) problems.push(`${doc}:${b.line} (${src.file}): ${problem}`);
      }
    }
    expect(problems).toEqual([]);
    // the worked examples are all there
    for (const f of [
      "test/fixtures/docs/plain_style/game.js",
      "test/fixtures/docs/plain_style/ui.html",
      "test/fixtures/docs/plain_style/scenes/main.scene.js",
      "test/fixtures/docs/plain_style/scripts/arena.js",
      "test/fixtures/docs/plain_style/playtests/main.test.js",
      "test/fixtures/docs/port_before/index.html",
      "test/fixtures/docs/port_after/game.js",
      "test/fixtures/docs/port_after/ui.html",
      "test/fixtures/docs/port_after/scenes/main.scene.js",
      "test/fixtures/docs/port_after/scripts/runner.js",
      "test/fixtures/docs/port_after/playtests/main.test.js",
      "test/fixtures/docs/push/scripts/pusher.js",
      "test/fixtures/docs/orbit/scripts/view.js",
    ])
      expect(named).toContain(f);
  });

  it("over 150 lines have a contents line after their first paragraph", () => {
    const dir = path.join(TEMPLATES, "references");
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".md"))) {
      const text = readFileSync(path.join(dir, f), "utf8");
      if (text.split("\n").length <= 150) continue;
      // the heading, a blank line, the paragraph, a blank line, then "Contents:"
      const afterParagraph = text.split("\n\n")[2] ?? "";
      expect({ f, contents: afterParagraph.startsWith("Contents: ") }).toEqual({ f, contents: true });
    }
  });

  it("give the camera rule the engine has: a Camera3D that enters takes over, and a camera that goes hands over to the first one left", { timeout: 120_000 }, async () => {
    const refs = referenceFiles();
    expect(refs["nodes.md"]).toContain("A Camera3D that enters the tree while `tree.camera` is unset makes itself `tree.camera`, so it takes over from raw\ncameras wherever they are in the tree");
    expect(refs["nodes.md"]).toContain("or when the camera that draws is freed,\nremoved or set `current = false`: then the first camera left in tree order draws, a raw one too, with other Camera3D\nnodes still in the tree.");
    expect(refs["nodes.md"]).toContain("Set it to false on the camera that draws and the first other camera\n  in the tree becomes `tree.camera`, a raw one too.");
    expect(refs["threejs-style.md"]).toContain("When\nthe camera that draws is freed, removed or set `current = false`, the first camera left in tree order draws, a raw\none too.");
    expect(sections(draumGuide()).get("Nodes, meshes, cameras and lights")).toContain("or when the camera that draws is freed, removed or set\n`current = false` (the first camera left in tree order draws)");
    for (const [doc, text] of docs()) expect({ doc, wrong: /a Camera3D draws, wherever|A Camera3D\s+draws instead of it/.test(text) }).toEqual({ doc, wrong: false });
    expect(refs["threejs-style.md"]).toContain("| `new THREE.PerspectiveCamera(…)` added with `this.add` | draws when the tree has no Camera3D");
    expect(refs["threejs-style.md"]).toContain("draws when the tree has no Camera3D (the first raw one in tree");
    expect(refs["porting.md"]).toContain("| the camera | a raw camera added with `this.add` in `ready()` (it draws when the tree has no Camera3D) |");
    const dir = fixtureCopy("docs/cameras");
    const camera = async (scene: string, seconds: number) => {
      const r = await cli(["run", "--seconds", String(seconds), "--scene", `scenes/${scene}.scene.js`], dir);
      expect(r.code).toBe(0);
      return r.stdout.split("\n").find((l) => l.startsWith("camera: "));
    };
    // a raw camera first in tree order still loses to the Camera3D
    expect(await camera("raw_first", 0.2)).toBe("camera: Camera3D Cam (Main/Cam)");
    // raw cameras only: the first in tree order
    expect(await camera("raw_only", 0.2)).toBe("camera: raw PerspectiveCamera in Main/B at (7, 7, 7)");
    // a Camera3D a script adds later takes over from the raw camera
    expect(await camera("late", 0.3)).toBe("camera: raw PerspectiveCamera in Main/L at (1, 2, 3)");
    expect(await camera("late", 1)).toBe("camera: Camera3D LateCam (Main/LateCam)");
    // the drawn Camera3D leaves: the first camera left in the tree draws, a raw one too
    expect(await camera("freed", 0.3)).toBe("camera: Camera3D CamB (Main/CamB)");
    expect(await camera("freed", 1)).toBe("camera: raw PerspectiveCamera in Main/Raw at (1, 2, 3)");
    // the drawn Camera3D is set current = false: the first other camera becomes tree.camera, the raw one here
    expect(await camera("current_off", 0.3)).toBe("camera: Camera3D CamA (Main/CamA)");
    expect(await camera("current_off", 1)).toBe("camera: tree.camera = PerspectiveCamera in Main/Raw");
    // a raw camera taken off its node with this.remove stops being tree.camera: none is left, so the default draws
    expect(await camera("removed", 0.3)).toBe("camera: tree.camera = PerspectiveCamera in Main/R");
    expect(await camera("removed", 1)).toBe("camera: none, the default camera at (0, 6, 12)");
    // one a script never added to the scene stays tree.camera
    expect(await camera("loose", 1)).toBe("camera: tree.camera = PerspectiveCamera");
    expect(refs["nodes.md"]).toContain("and when a raw camera that was in the scene is out of it at the end of a tick\n  (`this.remove(cam)`).");
  });

  it("show the habits block as check prints it for the lint/rules fixture, cut only where … stands", { timeout: 120_000 }, async () => {
    const cliRef = referenceFiles()["cli.md"];
    const part = sections(cliRef).get("The habits block")!;
    expect(part).toContain("This\nsample is `check` on the lint/rules fixture, cut where `…` stands:");
    const block = codeBlocks(part).find((b) => b.lines[0] === "habits:");
    expect(block).toBeDefined();
    // a job that fails prints to stderr
    const check = await cli(["check"], fixtureCopy("lint/rules"));
    expect({ code: check.code, stdout: check.stdout }).toEqual({ code: 1, stdout: "" });
    const lines = block!.lines.map((l) => (l.trim() === "…" ? "// …" : l));
    expect(matchFile(lines, check.stderr)).toBeUndefined();
  });

  it("say that run lists console.log, info and warn under prints, and console.error under console errors", { timeout: 120_000 }, async () => {
    const part = sections(referenceFiles()["threejs-style.md"]).get("Driving and testing plain code")!;
    expect(part).toContain("- Logs: `console.log`, `console.info` and `console.warn` in the game show in `run` under `prints:` with their game\n  time, as `print(…)` does (a warn line starts `warning: `), and in a playtest's log.");
    expect(part).toContain("`console.error` shows under\n  `console errors:` with its file:line (the fixture is `docs/logs`).");
    const dir = fixtureCopy("docs/logs");
    const ran = await cli(["run", "--seconds", "0.2"], dir);
    expect(ran.code).toBe(0);
    expect(ran.stdout).toContain(
      "\nconsole errors:\n  error in ready  scripts/logs.js:9:13\nprints (4):\n     0.00 s  log in ready\n     0.00 s  warning: warn in ready\n     0.00 s  info in ready\n     0.00 s  print in ready\n",
    );
    // a playtest's log has each line once: the console's lines are not also taken from the trace
    const tests = await cli(["playtest"], dir);
    expect(tests.code).toBe(0);
    expect(tests.stdout).toContain(
      "      log (5):\n           0.00 s  log in ready\n           0.00 s  warning: warn in ready\n           0.00 s  info in ready\n           0.00 s  error: error in ready\n           0.00 s  print in ready\n",
    );
  });

  it("say that a move within a tick keeps everything, and that a node added back later runs ready() again", { timeout: 120_000 }, async () => {
    const refs = referenceFiles();
    const lifetimes = sections(refs["scripts.md"]).get("Lifetimes")!;
    expect(lifetimes).toContain("- A node moved to another parent within one tick (`other.addChild(node)`) keeps everything, and its `ready()` does\n  not run again.");
    expect(lifetimes).toContain("Taken out and added back in a later tick, it has lost its listeners, intervals and connections, and\n  `ready()` runs again and makes them. The objects it added with `this.add` are still there, so make those once:");
    expect(sections(refs["threejs-style.md"]).get("Lifetimes of plain code")).toContain("- A node moved to another parent within one tick keeps its listeners, intervals and objects, and its `ready()` does\n  not run again.");
    const dir = fixtureCopy("docs/reparent");
    const counts = async (scene: string) => {
      const r = await cli(["run", "--scene", `scenes/${scene}.scene.js`, "--seconds", "2", "--press", "key:KeyQ@1.5"], dir);
      expect(r.code).toBe(0);
      return /1\.90 s {2}(readies=.*)/.exec(r.stdout)?.[1];
    };
    // one key press and one emit after the move: one ready(), one listener, one interval, one mesh
    expect(await counts("move")).toBe("readies=1 keys=1 hits=1 ticks=18 meshes=1");
    // taken out, added back in a later tick: the listener, interval and connection were cleaned up and ready() made
    // them again, the mesh was not
    expect(await counts("later")).toBe("readies=2 keys=1 hits=1 ticks=15 meshes=2");
    // the same, with the mesh made once
    expect(await counts("guarded")).toBe("readies=2 keys=1 hits=1 ticks=15 meshes=1");
  });

  it("show what run prints for changeScene to a scene that did not load", { timeout: 120_000 }, async () => {
    const part = sections(referenceFiles()["scenes.md"]).get("Changing scenes")!;
    const block = codeBlocks(part).find((b) => b.lines[0] === "load errors:");
    expect(block).toBeDefined();
    // a job that fails prints to stderr
    const r = await cli(["run", "--seconds", "0.5"], fixtureCopy("docs/broken_scene"));
    expect({ code: r.code, stdout: r.stdout }).toEqual({ code: 1, stdout: "" });
    expect(r.stderr).toContain(`\n${block!.lines.join("\n")}\n`);
    // the current scene stays
    expect(r.stderr).toContain("\nnodes at 0.50 s:\n  Main/Go  Go: Node3D");
  });

  it("quote the async-hook line that check and run both print", { timeout: 120_000 }, async () => {
    const m = /`(warning {2}scripts\/hooks\.js:5:3 {2}async-hook: [^`]*?) …`/.exec(referenceFiles()["scripts.md"]);
    expect(m).not.toBeNull();
    const dir = fixtureCopy("habits/async_hooks");
    const check = await cli(["check"], dir);
    const ran = await cli(["run", "--seconds", "0.2"], dir);
    expect(check.stdout).toContain(`  ${m![1]}`);
    expect(ran.stdout).toContain(`  ${m![1]}`);
  });

  it("map OrbitControls on renderer.domElement to this.tree.canvas in porting.md", () => {
    const row = referenceFiles()["porting.md"]
      .split("\n")
      .find((l) => l.startsWith("| `new OrbitControls(camera, renderer.domElement)`"));
    expect(row).toContain("PointerLockControls");
    expect(row).toContain("`this.tree.canvas`");
  });

  it("give a fixture that exists for every row of the habit table", () => {
    const text = referenceFiles()["threejs-style.md"];
    const lines = text.split("\n");
    const head = lines.indexOf("| Habit | What happens here | Fixture |");
    expect(head).toBeGreaterThan(0);
    const rows: string[] = [];
    for (let i = head + 2; i < lines.length && lines[i].startsWith("|"); i++) rows.push(lines[i]);
    expect(rows.length).toBeGreaterThan(10);
    for (const row of rows) {
      const cells = row.split(" | ");
      const fixtures = [...cells.at(-1)!.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
      expect({ row: cells[0], fixtures: fixtures.length > 0 }).toEqual({ row: cells[0], fixtures: true });
      for (const f of fixtures) expect({ row: cells[0], fixture: f, exists: existsSync(path.join(FIXTURES, f)) }).toEqual({ row: cells[0], fixture: f, exists: true });
    }
  });
});

describe("the matcher for code blocks", () => {
  const file = "a\n  b\n  c\nd\n";
  it("takes a whole file, an excerpt with // … lines, and an excerpt from a deeper indentation", () => {
    expect(matchFile(["a", "  b", "  c", "d"], file)).toBeUndefined();
    expect(matchFile(["a", "// …", "d"], file)).toBeUndefined();
    expect(matchFile(["// …", "b", "c", "// …"], file)).toBeUndefined();
  });
  it("refuses a changed line, a missing // … at a cut, and parts out of order", () => {
    expect(matchFile(["a", "  b", "  x", "d"], file)).toMatch(/not in the file/);
    expect(matchFile(["a", "  b"], file)).toBeDefined();
    expect(matchFile(["// …", "d", "// …", "a"], file)).toBeDefined();
  });
});

describe("the draum skill", () => {
  it("SKILL.md is a frontmatter, the marker, and the overview", () => {
    const skill = skillFiles(VERSION)["SKILL.md"];
    const m = /^---\nname: draum\ndescription: "([^"]+)"\n---\n(.*)\n\n/.exec(skill);
    expect(m).not.toBeNull();
    const [whole, description, marker] = m!;
    expect(marker).toBe(skillMarker(VERSION));
    expect(skill.slice(whole.length)).toBe(draumGuide());
    expect(description).toContain("The framework style is recommended");
    expect(description).toMatch(/plain three\.js code .* is also supported/);
  });

  it("prints SKILL.md, and one reference by its name with or without .md, or by its path as the overview names it", async () => {
    const files = skillFiles(VERSION);
    expect((await cli(["skill"])).stdout).toBe(files["SKILL.md"]);
    expect((await cli(["skill", "--ref", "scripts"])).stdout).toBe(readFileSync(path.join(TEMPLATES, "references", "scripts.md"), "utf8"));
    expect((await cli(["skill", "--ref", "porting.md"])).stdout).toBe(readFileSync(path.join(TEMPLATES, "references", "porting.md"), "utf8"));
    expect((await cli(["skill", "--ref", "references/scenes.md"])).stdout).toBe(readFileSync(path.join(TEMPLATES, "references", "scenes.md"), "utf8"));
    expect((await cli(["skill", "--ref", "references/skap"])).stdout).toBe(skapGuide());
    const nope = await cli(["skill", "--ref", "nope"]);
    expect(nope.code).toBe(1);
    expect(nope.stdout).toBe("");
    const names = Object.keys(files)
      .filter((f) => f.startsWith("references/"))
      .map((f) => path.basename(f, ".md"));
    expect(nope.stderr).toBe(`error: no reference "nope" (references: ${names.join(", ")})\n`);
  });

  it("installs to a folder, checks it, and reports a changed or missing file as stale", async () => {
    // run from the folder above, so the messages show the skill folder as "draum"
    const parent = mkdtempSync(path.join(tmpdir(), "draum-skill-"));
    const dir = path.join(parent, "draum");
    const shown = "draum";
    const check = () => cli(["skill", "--check", "--dir", shown], parent);
    const install = () => cli(["skill", "--install", "--dir", shown], parent);

    expect(await check()).toEqual({ stdout: `skill: not installed at ${shown}; run draum skill --install\n`, stderr: "", code: 1 });

    const files = skillFiles(VERSION);
    const installed = await install();
    expect(installed.stdout).toBe(`skill: installed draum ${VERSION} at ${shown}: SKILL.md and ${Object.keys(files).length - 1} references\n`);
    for (const [f, text] of Object.entries(files)) expect(readFileSync(path.join(dir, f), "utf8"), f).toBe(text);
    expect(await check()).toEqual({ stdout: `skill: up to date (draum ${VERSION}, ${shown})\n`, stderr: "", code: 0 });

    // one byte more in SKILL.md
    appendFileSync(path.join(dir, "SKILL.md"), "x");
    expect(await check()).toEqual({
      stdout: `skill: stale: ${shown}/SKILL.md differs from this draum (${VERSION}); run draum skill --install\n`,
      stderr: "",
      code: 1,
    });

    await install();
    rmSync(path.join(dir, "references", "porting.md"));
    expect(await check()).toEqual({
      stdout: `skill: stale: ${shown}/references/porting.md differs from this draum (${VERSION}); run draum skill --install\n`,
      stderr: "",
      code: 1,
    });

    // a file the person added stays through --install, and the check passes with it there
    writeFileSync(path.join(dir, "references", "my-notes.md"), "my notes\n");
    await install();
    expect(readFileSync(path.join(dir, "references", "my-notes.md"), "utf8")).toBe("my notes\n");
    expect((await check()).stdout).toBe(`skill: up to date (draum ${VERSION}, ${shown})\n`);

    // cli.md shows the same messages, for a folder named my-skill
    const cliRef = referenceFiles()["cli.md"];
    for (const f of ["SKILL.md", "references/porting.md"])
      expect(cliRef).toContain(`skill: stale: my-skill/${f} differs from this draum (${VERSION}); run draum skill --install\n`);
  });
});

describe("init and the examples", () => {
  let dir: string;
  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "draum-init-guide-"));
    await cli(["init", dir]);
  });

  it("init writes the overview as AGENTS.md and no references/ folder", () => {
    expect(readFileSync(path.join(dir, "AGENTS.md"), "utf8")).toBe(draumGuide());
    expect(existsSync(path.join(dir, "references"))).toBe(false);
  });

  it("the examples' AGENTS.md are what init writes", () => {
    const written = readFileSync(path.join(dir, "AGENTS.md"), "utf8");
    for (const ex of ["chest-run", "horde"]) expect(readFileSync(path.join(PKG_ROOT, "examples", ex, "AGENTS.md"), "utf8"), ex).toBe(written);
  });
});

describe("the docs fixtures run", () => {
  for (const [name, count] of [["plain_style", 5], ["port_after", 4], ["push", 2], ["orbit", 2]] as const) {
    it(`${name}: check passes and its ${count} playtests pass`, { timeout: 240_000 }, async () => {
      const dir = mkdtempSync(path.join(tmpdir(), `draum-docs-${name}-`));
      cpSync(path.join(FIXTURES, "docs", name), dir, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) });
      const check = await cli(["check"], dir);
      expect({ code: check.code, end: check.stdout.split("\n").filter(Boolean).at(-1) }).toEqual({ code: 0, end: "ok" });
      const tests = await cli(["playtest"], dir);
      expect(tests.code).toBe(0);
      expect(tests.stdout).toContain(`${count} passed`);
      expect(tests.stdout).not.toMatch(/\bfailed\b/);
    });
  }
});
