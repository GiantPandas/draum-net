import { cpSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { describe, expect, it } from "vitest";
import { buildGame } from "../src/node/build.ts";
import { runJob, type Job, type JobResult } from "../src/node/jobs.ts";
import { packageDir, PKG_ROOT } from "../src/node/paths.ts";
import { glArgs } from "../src/node/renderer.ts";
import { startServer, type Running } from "../src/node/server.ts";
import { patchThreeCore } from "../src/node/three-uuid.ts";

/**
 * Seeded random numbers, on copies of test/fixtures/habits: Math.random in game code is the tree's stream, module
 * scope draws from a fixed boot stream, three's uuids and the engine's own work (draws, the studio's tools) use the
 * browser's, so a decorative `new THREE.Object3D()` or a studio click never changes a run.
 */

const FIXTURES = path.join(PKG_ROOT, "test", "fixtures", "habits");
type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;

interface Summary {
  prints: { t: number; text: string }[];
  errors: unknown[];
  samples: { t: number; values: Record<string, unknown> }[];
}

/** A copy of a fixture game (changed by `edit` first) with a server on it. */
async function open(name: string, edit?: (root: string) => void) {
  const root = mkdtempSync(path.join(tmpdir(), `draum-${name}-`));
  cpSync(path.join(FIXTURES, name), root, { recursive: true });
  edit?.(root);
  const server: Running = await startServer({ root });
  const job = (j: JobInput): Promise<JobResult> => runJob({ renderer: server.renderer, root }, { cwd: root, ...j } as Job);
  const summary = (r: JobResult): Summary => {
    const file = r.files!.find((f) => f.endsWith(".json"))!;
    return JSON.parse(readFileSync(path.join(root, file), "utf8")).summary;
  };
  return { root, server, job, summary, close: () => server.close() };
}

/** Replaces one text in a file of the copy; the text must be there. */
function replaceIn(root: string, file: string, from: string, to: string) {
  const p = path.join(root, file);
  const text = readFileSync(p, "utf8");
  if (!text.includes(from)) throw new Error(`${file} has no ${from}`);
  writeFileSync(p, text.split(from).join(to));
}

/** h03's print: "spawn <x> <z> module <roll> tree <roll>". */
function spawnOf(s: Summary) {
  const m = /^spawn (\S+) (\S+) module (\S+) tree (\S+)$/.exec(s.prints.find((p) => p.text.startsWith("spawn"))!.text)!;
  return { spawn: [m[1], m[2]], module: m[3], tree: m[4] };
}

describe("seeded random", () => {
  it("h03: module-scope numbers and the scene's scatter are the same in every run and every seed; ready() follows the seed", async () => {
    const g = await open("h03_random");
    try {
      const run = async (seed?: number) => {
        const s = g.summary(await g.job({ kind: "run", seconds: 1, seed, trace: ["Rock0.position.x", "Rock0.position.z", "Probe.moduleRoll"] }));
        return { ...spawnOf(s), rock: [s.samples[0].values["Rock0.position.x"], s.samples[0].values["Rock0.position.z"]], moduleRoll: s.samples[0].values["Probe.moduleRoll"] };
      };
      const [a, b, c] = [await run(), await run(), await run(2)];
      expect(b).toEqual(a);
      expect(c.module).toBe(a.module);
      expect(c.moduleRoll).toBe(a.moduleRoll);
      expect(c.rock).toEqual(a.rock);
      expect(c.spawn).not.toEqual(a.spawn);
      expect(c.tree).not.toBe(a.tree);
    } finally {
      await g.close();
    }
  });

  it("port_probe5: the same score with and without `new THREE.Object3D()`, with tree.random or with Math.random", async () => {
    const scores: Record<string, unknown> = {};
    const variants: Record<string, (root: string) => void> = {
      plain: () => {},
      "no Object3D": (r) => replaceIn(r, "scripts/runner.js", "new THREE.Object3D();", ""),
      "Math.random": (r) => replaceIn(r, "scripts/runner.js", "this.tree.random.randf()", "Math.random()"),
      "Math.random, no Object3D": (r) => {
        replaceIn(r, "scripts/runner.js", "this.tree.random.randf()", "Math.random()");
        replaceIn(r, "scripts/runner.js", "new THREE.Object3D();", "");
      },
    };
    for (const [name, edit] of Object.entries(variants)) {
      const g = await open("port_probe5", edit);
      try {
        const s = g.summary(await g.job({ kind: "run", seconds: 20, seed: 1, trace: ["Runner.score", "Runner.gameOver", "Runner.obstacles.length"] }));
        expect(s.errors).toEqual([]);
        scores[name] = s.samples.map((x) => x.values);
      } finally {
        await g.close();
      }
    }
    // standing still, the runner is hit before 20 s
    expect((scores.plain as { "Runner.gameOver": boolean }[]).at(-1)!["Runner.gameOver"]).toBe(true);
    for (const name of Object.keys(variants)) expect({ name, samples: scores[name] }).toEqual({ name, samples: scores.plain });
  });

  it("draws, the dev page's tools and polls, and an asset reload use none of the game's numbers", async () => {
    // the asset's build draws numbers, after the reload's awaits
    const g = await open("cold_tla", (root) =>
      replaceIn(root, "assets/chest.asset.js", "export default function build({ width: W, depth: D, height: H, wood, metal, gold }) {", "export default function build({ width: W, depth: D, height: H, wood, metal, gold }) {\n  for (let i = 0; i < 5; i++) Math.random();"),
    );
    const browser = await chromium.launch({ args: glArgs() });
    try {
      const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
      await page.goto(`${g.server.url}/play.html?mode=dev`);
      await page.waitForFunction(() => (window.draum?.status().tick ?? 0) > 30, null, { timeout: 30_000 });
      await page.evaluate(() => window.draum!.setHold(true));
      await page.waitForTimeout(200);
      const count = () => page.evaluate(() => ({ draws: window.draum!.engine.tree!.random.draws, tick: window.draum!.status().tick }));
      const before = await count();
      await page.evaluate(() => window.draum!.setDebug(true));
      await page.waitForTimeout(150);
      await page.evaluate(() => window.draum!.setDebug(false));
      await page.evaluate(() => window.draum!.setFree(true));
      await page.mouse.move(400, 300);
      await page.mouse.down();
      await page.mouse.move(460, 320, { steps: 5 });
      await page.mouse.up();
      await page.waitForTimeout(150);
      await page.evaluate(() => window.draum!.setFree(false));
      await page.evaluate(() => {
        const a = window.draum!;
        a.editor!.enable(true);
        a.editor!.select(a.snapshot().children![0].id);
      });
      await page.waitForTimeout(150);
      await page.evaluate(() => window.draum!.editor!.disable());
      for (let i = 0; i < 10; i++) await page.evaluate(() => [window.draum!.status(), window.draum!.snapshot()].length);
      expect(await page.evaluate(() => window.draum!.reloadAsset("assets/chest.asset.js"))).toBeGreaterThan(0);
      await page.waitForTimeout(150);
      expect(await count()).toEqual(before);
      // the game plays on after the reload
      await page.evaluate(() => window.draum!.setHold(false));
      await page.waitForFunction((tick) => window.draum!.status().tick > tick + 10, before.tick, { timeout: 10_000 });
      expect(await page.evaluate(() => window.draum!.engine.busy)).toBe(0);
    } finally {
      await browser.close();
      await g.close();
    }
  });

  it("a shader reload, whose module draws numbers as it evaluates, uses none of the game's", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "draum-shaders-reload-"));
    cpSync(path.join(PKG_ROOT, "test", "fixtures", "shaders"), root, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) });
    replaceIn(root, "shaders/wave.shader.js", "import * as THREE from 'three';", "import * as THREE from 'three';\nconst OFFSET = Math.random() + Math.random() + Math.random();");
    const server = await startServer({ root });
    const browser = await chromium.launch({ args: glArgs() });
    try {
      const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
      await page.goto(`${server.url}/play.html?mode=dev`);
      await page.waitForFunction(() => (window.draum?.status().tick ?? 0) > 30, null, { timeout: 30_000 });
      await page.evaluate(() => window.draum!.setHold(true));
      await page.waitForTimeout(200);
      const count = () => page.evaluate(() => ({ draws: window.draum!.engine.tree!.random.draws, tick: window.draum!.status().tick }));
      const before = await count();
      expect(await page.evaluate(() => window.draum!.reloadShader("shaders/wave.shader.js"))).toBeGreaterThan(0);
      await page.waitForTimeout(150);
      expect(await count()).toEqual(before);
    } finally {
      await browser.close();
      await server.close();
    }
  });

  it("a shader's seeded() puts the game's Math.random back", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "draum-shaders-random-"));
    cpSync(path.join(PKG_ROOT, "test", "fixtures", "shaders"), root, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) });
    const server = await startServer({ root });
    try {
      const r = await server.renderer.session((page) =>
        page.evaluate(async () => {
          const a = window.draum!;
          await a.start({});
          // update() runs before every frame, inside seeded()
          await a.advance(0.5, { frames: true });
          await a.render(1);
          const draws = a.engine.tree!.random.draws;
          // this page code runs as the game: Math.random is the tree's stream
          Math.random();
          return { name: Math.random.name, drawn: a.engine.tree!.random.draws - draws };
        }),
      );
      expect(r).toEqual({ name: "harnessRandom", drawn: 1 });
    } finally {
      await server.close();
    }
  });
});

describe("three's uuids", () => {
  it("the installed three.core.js has the 4 Math.random() calls in generateUUID that the transform replaces", () => {
    const file = path.join(packageDir("three"), "build", "three.core.js");
    const code = readFileSync(file, "utf8");
    const out = patchThreeCore(code);
    const start = out.indexOf("function generateUUID() {");
    const body = out.slice(start, out.indexOf("\n}", start));
    expect(body.split("_draumNativeRandom()").length - 1).toBe(4);
    expect(body).not.toContain("Math.random()");
    expect(out).toContain("const _draumNativeRandom = Math.random;\nfunction generateUUID() {");
    expect(() => patchThreeCore(code.replace("Math.random()", "0"))).toThrow("three.core.js: generateUUID has 3 Math.random() calls, expected 4; update src/node/three-uuid.ts for this three version");
  });

  it("h03 built as a static game boots to the same module-scope numbers as the served game", async () => {
    const g = await open("h03_random");
    const out = path.join(g.root, "dist");
    const browser = await chromium.launch({ args: glArgs() });
    const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript" };
    const http = createServer((req, res) => {
      let f = path.join(out, decodeURIComponent(req.url!.split("?")[0]));
      if (existsSync(f) && statSync(f).isDirectory()) f = path.join(f, "index.html");
      if (!existsSync(f)) {
        res.statusCode = 404;
        return res.end();
      }
      res.setHeader("content-type", types[path.extname(f)] ?? "application/octet-stream");
      res.end(readFileSync(f));
    });
    const rolls = (page: Page) =>
      page.evaluate(() => {
        const t = window.draum!.engine.tree!;
        const rock = t.find("Rock0")!.position;
        return { moduleRoll: (t.find("Probe") as unknown as { moduleRoll: number }).moduleRoll, rock: [rock.x, rock.z] };
      });
    try {
      const page = await browser.newPage();
      await page.goto(`${g.server.url}/play.html?mode=dev`);
      await page.waitForFunction(() => (window.draum?.status().tick ?? 0) > 0, null, { timeout: 30_000 });
      const served = await rolls(page);

      expect((await buildGame(g.root, out)).ok).toBe(true);
      await new Promise<void>((ok) => http.listen(0, "127.0.0.1", ok));
      const built = await browser.newPage();
      await built.goto(`http://127.0.0.1:${(http.address() as { port: number }).port}/`);
      await built.waitForFunction(() => (window.draum?.status().tick ?? 0) > 0, null, { timeout: 30_000 });
      expect(await rolls(built)).toEqual(served);
    } finally {
      await browser.close();
      http.close();
      await g.close();
    }
  });
});
