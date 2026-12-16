import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Route } from "playwright";
import { describe, expect, it } from "vitest";
import { runJob, type Job, type JobResult } from "../src/node/jobs.ts";
import { PKG_ROOT } from "../src/node/paths.ts";
import { glArgs } from "../src/node/renderer.ts";
import { startServer, type Running } from "../src/node/server.ts";

/**
 * Tracked loads, on copies of test/fixtures/habits: fetch, three's loaders and the code after their awaits run at a
 * tick boundary, the same tick in every run. Headless, every load a tick began is in before the next tick.
 */

const FIXTURES = path.join(PKG_ROOT, "test", "fixtures", "habits");
type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;

interface Summary {
  ticks: number;
  prints: { t: number; text: string }[];
  errors: unknown[];
  warnings: { t: number; text: string }[];
  nodes: { path: string; fields?: Record<string, unknown> }[];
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

const fields = (s: Summary, p: string) => s.nodes.find((n) => n.path === p)!.fields!;

/** Replaces one text in a file of the copy; the text must be there. */
function replaceIn(root: string, file: string, from: string, to: string) {
  const p = path.join(root, file);
  const text = readFileSync(p, "utf8");
  if (!text.includes(from)) throw new Error(`${file} has no ${from}`);
  writeFileSync(p, text.split(from).join(to));
}

/**
 * In a dev page: a start from a frame callback that runs right after the engine's, whose tick is still waiting for its
 * loads. Then 1.5 s of play, and h11's Probe as it is. A string: the page imports the engine's natives itself.
 */
const START_IN_FRAME = `(async () => {
  const { natives } = await import("draum/page");
  const a = window.draum;
  await new Promise((done) => natives.raf(() => natives.raf(() => { void a.start({}); done(); })));
  await new Promise((r) => natives.setTimeout(r, 1500));
  const p = a.engine.tree.find("Probe");
  return { loaded: p.loaded, at: p.loadedAtTick, busy: a.engine.busy };
})()`;

describe("loads", () => {
  it("h11: an async ready() that fetches level data applies it at tick 0; both playtests pass", async () => {
    const g = await open("h11_fetch");
    try {
      const r = await g.job({ kind: "run", seconds: 1 });
      expect(r.ok).toBe(true);
      expect(g.summary(r).prints.map((p) => p.text)).toContain("level data applied at tick 0 time 0.000");
      const t = await g.job({ kind: "playtest" });
      expect(t.ok).toBe(true);
      expect(t.text).toContain("2 passed");
    } finally {
      await g.close();
    }
  });

  it("h14: two GLTFLoader.load calls are both in at tick 0, in the order they were made", async () => {
    const g = await open("h14_gltf");
    try {
      const s = g.summary(await g.job({ kind: "run", seconds: 1 }));
      expect(s.prints.map((p) => p.text).filter((t) => t.startsWith("glb"))).toEqual(["glb loaded (page-relative) at tick 0", "glb loaded (module-relative) at tick 0"]);
    } finally {
      await g.close();
    }
  });

  it("a fetch made in process() at tick 30 is applied before tick 31; an async ready() awaiting a timer and a cached texture land on their ticks, the same in every run", async () => {
    const g = await open("loads");
    try {
      const runs = [g.summary(await g.job({ kind: "run", seconds: 1 })), g.summary(await g.job({ kind: "run", seconds: 1 }))];
      for (const s of runs) {
        expect(s.errors).toEqual([]);
        expect(s.ticks).toBe(60);
        expect(fields(s, "World/MidFetch")).toMatchObject({ fetchedAt: 31, spawn: [2, 1, -3] });
        // the timer fires in the tick at 0.5 s (30); the code after the await runs right after that tick
        expect(fields(s, "World/AsyncReady")).toMatchObject({ firedAt: 30, setAt: 31 });
        // three's own setTimeout(0) for an image in THREE.Cache: the next tick
        expect(fields(s, "World/Cached")).toMatchObject({ loadedAt: 1 });
      }
      const rolled = runs.map((s) => s.prints.find((p) => p.text.startsWith("v set"))!.text);
      expect(rolled[0]).toMatch(/^v set after the timer of tick 30 v 0\.\d{6}$/);
      expect(rolled[1]).toBe(rolled[0]);
      expect(runs[1].prints).toEqual(runs[0].prints);
    } finally {
      await g.close();
    }
  });

  it("a 404 and a load outside the game folder are warnings at the game's line", async () => {
    const g = await open("loads");
    try {
      const file = path.join(g.root, "scripts", "probes.js");
      const text = readFileSync(file, "utf8");
      writeFileSync(file, text.replace("    fetch('data/level.json')", "    fetch('https://example.invalid/level.json').catch(() => {}); fetch('data/missing.json')"));
      const s = g.summary(await g.job({ kind: "run", seconds: 1 }));
      expect(s.warnings.map((w) => w.text)).toEqual([
        expect.stringMatching(/^load of "https:\/\/example\.invalid\/level\.json" was blocked at scripts\/probes\.js:14:\d+: headless runs reach only the game folder; copy the file into it$/),
        expect.stringMatching(/^fetch\("data\/missing\.json"\) got 404 at scripts\/probes\.js:14:\d+: the game folder has no data\/missing\.json \(relative URLs resolve against the game folder\)$/),
      ]);
    } finally {
      await g.close();
    }
  });

  it("a replay run on past the end of its recording gets the loads made after it", async () => {
    const g = await open("loads", (root) => replaceIn(root, "scripts/probes.js", "if (this.tree.tick !== 30) return;", "if (this.tree.tick !== 30 && this.tree.tick !== 90) return;"));
    try {
      const r = await g.job({ kind: "run", seconds: 1 });
      const trace = r.files!.find((f) => f.endsWith(".json"))!;
      expect(JSON.parse(readFileSync(path.join(g.root, trace), "utf8")).recording).toMatchObject({ ticks: 60, io: true, input: [[31, "io", 1]] });
      // the fetch at tick 90 is past the recording: it arrives before the next tick, as in a run
      expect(fields(g.summary(await g.job({ kind: "run", seconds: 2 })), "World/MidFetch")).toMatchObject({ fetchedAt: 91 });
      expect(fields(g.summary(await g.job({ kind: "run", replay: trace, seconds: 2 })), "World/MidFetch")).toMatchObject({ fetchedAt: 91 });
    } finally {
      await g.close();
    }
  });

  it("a start during a live frame's tick, and two starts at once, keep the new tree's loads; every start ends", async () => {
    const g = await open("h11_fetch");
    const browser = await chromium.launch({ args: glArgs() });
    try {
      const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
      await page.goto(`${g.server.url}/play.html?mode=dev`);
      await page.waitForFunction(() => (window.draum?.status().tick ?? 0) > 20, null, { timeout: 30_000 });
      for (let i = 0; i < 3; i++) expect(await page.evaluate(START_IN_FRAME)).toEqual({ loaded: true, at: 0, busy: 0 });

      // two Restart clicks while the level data takes 400 ms
      await page.route("**/data/level.json", async (route) => {
        await new Promise((r) => setTimeout(r, 400));
        await route.continue();
      });
      type Starts = { __starts: string[] };
      await page.evaluate(() => {
        const ended: string[] = ((window as unknown as Starts).__starts = []);
        void window.draum!.restart().then(() => ended.push("first"));
      });
      await new Promise((r) => setTimeout(r, 100));
      await page.evaluate(() => void window.draum!.restart().then(() => (window as unknown as Starts).__starts.push("second")));
      await page.waitForFunction(() => (window as unknown as Starts).__starts.length === 2 && window.draum!.status().tick > 30, null, { timeout: 10_000 });
      const after = await page.evaluate(() => {
        const p = window.draum!.engine.tree!.find("Probe") as unknown as { loaded: boolean; loadedAtTick: number };
        return { starts: (window as unknown as Starts).__starts, busy: window.draum!.engine.busy, loaded: p.loaded, at: p.loadedAtTick };
      });
      expect(after).toEqual({ starts: ["first", "second"], busy: 0, loaded: true, at: 0 });
    } finally {
      await browser.close();
      await g.close();
    }
  });

  it("a LoadingManager hears of an image when the game gets it, so live play and its replay agree", async () => {
    const g = await open("loads", (root) => {
      replaceIn(
        root,
        "scripts/probes.js",
        "// Habit: an async ready()",
        `// Habit: a LoadingManager over a TextureLoader load in the middle of a game whose ticks cost a few ms.
export class Managed extends Node3D {
  managerAt = -1;
  texAt = -1;
  cost = 0;
  process() {
    let s = 0;
    for (let i = 0; i < 3e6; i++) s += Math.sqrt(i);
    this.cost = s > 0 ? 1 : 0;
    if (this.tree.tick !== 30) return;
    const manager = new THREE.LoadingManager(() => (this.managerAt = this.tree.tick));
    new THREE.TextureLoader(manager).load('images/dot.svg?managed', () => (this.texAt = this.tree.tick));
  }
}

// Habit: an async ready()`,
      );
      replaceIn(root, "scenes/main.scene.js", "import { AsyncReady, Cached, MidFetch }", "import { AsyncReady, Cached, Managed, MidFetch }");
      replaceIn(root, "scenes/main.scene.js", "  node(Cached, { name: 'Cached' }),", "  node(Cached, { name: 'Cached' }),\n  node(Managed, { name: 'Managed' }),");
    });
    const browser = await chromium.launch({ args: glArgs() });
    type Managed = { managerAt: number; texAt: number };
    try {
      const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
      // the image takes 200 ms: the manager would hear of it at that wall time, a different tick in each run
      await page.route(/dot\.svg\?managed$/, async (route) => {
        await new Promise((r) => setTimeout(r, 200));
        await route.continue();
      });
      await page.goto(`${g.server.url}/play.html?mode=dev`);
      await page.waitForFunction(() => ((window.draum?.engine.tree?.find("Managed") as unknown as Managed | null)?.texAt ?? -1) > 0, null, { timeout: 30_000 });
      const live = await page.evaluate(() => {
        const a = window.draum!;
        a.setHold(true);
        const n = a.engine.tree!.find("Managed") as unknown as Managed;
        return { at: { managerAt: n.managerAt, texAt: n.texAt }, rec: a.recording() };
      });
      expect(live.at.managerAt).toBe(live.at.texAt);
      expect(live.at.texAt).toBeGreaterThan(31);
      for (let i = 0; i < 2; i++) {
        const replayed = await g.server.renderer.session((p) =>
          p.evaluate(async (rec) => {
            const a = window.draum!;
            await a.start({ input: rec.input, ticks: rec.ticks });
            await a.stepTicks(rec.ticks);
            const n = a.engine.tree!.find("Managed") as unknown as Managed;
            return { managerAt: n.managerAt, texAt: n.texAt };
          }, live.rec),
        );
        expect(replayed).toEqual(live.at);
      }
    } finally {
      await browser.close();
      await g.close();
    }
  });

  it("live, a slow fetch lands at the first tick after it finished, and its recording replays it at that tick headless", async () => {
    const g = await open("loads");
    const browser = await chromium.launch({ args: glArgs() });
    try {
      const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
      // the level data takes 200 ms: about 12 ticks of live play
      await page.route("**/data/level.json", async (route) => {
        await new Promise((r) => setTimeout(r, 200));
        await route.continue();
      });
      await page.goto(`${g.server.url}/play.html?mode=dev`);
      await page.waitForFunction(() => ((window.draum?.engine.tree?.find("MidFetch") as unknown as { fetchedAt: number } | null)?.fetchedAt ?? -1) > 0, null, { timeout: 30_000 });
      const live = await page.evaluate(() => {
        const a = window.draum!;
        a.setHold(true);
        return { fetchedAt: (a.engine.tree!.find("MidFetch") as unknown as { fetchedAt: number }).fetchedAt, rec: a.recording() };
      });
      expect(live.fetchedAt).toBeGreaterThan(36);
      expect(live.rec.io).toBe(true);
      expect(live.rec.input).toContainEqual([live.fetchedAt, "io", 1]);
      const replayed = await g.server.renderer.session((p) =>
        p.evaluate(async (rec) => {
          const a = window.draum!;
          await a.start({ input: rec.input });
          await a.stepTicks(rec.ticks);
          return (a.engine.tree!.find("MidFetch") as unknown as { fetchedAt: number }).fetchedAt;
        }, live.rec),
      );
      expect(replayed).toBe(live.fetchedAt);
    } finally {
      await browser.close();
      await g.close();
    }
  });

  it("a load still on its way when a live recording ends stays out of its replays: headless, from the CLI and in the studio's reload", async () => {
    const g = await open("loads");
    const browser = await chromium.launch({ args: glArgs() });
    // the level data takes 3 s: the fetch at tick 30 is still on its way when the recording is taken
    const slow = async (route: Route) => {
      await new Promise((r) => setTimeout(r, 3000));
      await route.continue().catch(() => {});
    };
    type Mid = { fetchedAt: number };
    try {
      const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
      await page.route("**/data/level.json", slow);
      await page.goto(`${g.server.url}/play.html?mode=dev`);
      await page.waitForFunction(() => (window.draum?.status().tick ?? 0) > 60, null, { timeout: 30_000 });
      const live = await page.evaluate(() => {
        const a = window.draum!;
        a.setHold(true);
        return { fetchedAt: (a.engine.tree!.find("MidFetch") as unknown as Mid).fetchedAt, rec: a.recording() };
      });
      expect(live.fetchedAt).toBe(-1);
      expect(live.rec).toMatchObject({ harness: 1, io: true, input: [] });

      const headless = await g.server.renderer.session((p) =>
        p.evaluate(async (rec) => {
          const a = window.draum!;
          await a.start({ input: rec.input, ticks: rec.ticks, io: rec.io });
          await a.stepTicks(rec.ticks);
          const recorded = (a.engine.tree!.find("MidFetch") as unknown as Mid).fetchedAt;
          // a recorded policy without `until` covers every boundary
          await a.start({});
          a.engine.loadPolicy = { kind: "recorded", byTick: new Map() };
          await a.stepTicks(60);
          return { recorded, withoutUntil: (a.engine.tree!.find("MidFetch") as unknown as Mid).fetchedAt };
        }, live.rec),
      );
      expect(headless).toEqual({ recorded: -1, withoutUntil: -1 });

      const file = path.join(g.root, "live.json");
      writeFileSync(file, JSON.stringify(live.rec));
      expect(fields(g.summary(await g.job({ kind: "run", replay: file })), "World/MidFetch")).toMatchObject({ fetchedAt: -1 });

      const studio = await browser.newPage({ viewport: { width: 640, height: 360 } });
      await studio.route("**/data/level.json", slow);
      await studio.goto(`${g.server.url}/play.html?mode=dev&held=1`);
      await studio.waitForFunction(() => !!window.draum, null, { timeout: 30_000 });
      const reload = await studio.evaluate(async (rec) => {
        const a = window.draum!;
        const res = await a.replay(rec);
        a.setHold(true);
        return { ticks: res.ticks, ms: res.ms, fetchedAt: (a.engine.tree!.find("MidFetch") as unknown as Mid).fetchedAt };
      }, live.rec);
      expect(reload).toMatchObject({ ticks: live.rec.ticks, fetchedAt: -1 });
      // and it did not wait for the slow load
      expect(reload.ms).toBeLessThan(2000);
    } finally {
      await browser.close();
      await g.close();
    }
  });
});

describe("the game folder as the page's base", () => {
  it("a HUD link to a fragment (href=\"#\") keeps the game page", async () => {
    const g = await open("owners");
    const browser = await chromium.launch({ args: glArgs() });
    try {
      const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
      await page.goto(`${g.server.url}/play.html?mode=dev`);
      await page.waitForFunction(() => (window.draum?.status().tick ?? 0) > 10, null, { timeout: 30_000 });
      await page.click("#jump");
      // still the game page, and the game still runs
      await page.waitForFunction(() => (window.draum?.status().tick ?? 0) > 40, null, { timeout: 10_000 });
      expect(new URL(page.url()).pathname).toBe("/play.html");
    } finally {
      await browser.close();
      await g.close();
    }
  });
});

describe("async hooks", () => {
  it("an async process or physicsProcess is warned about once for each class", async () => {
    const g = await open("async_hooks");
    try {
      const s = g.summary(await g.job({ kind: "run", seconds: 1 }));
      expect(s.warnings.map((w) => w.text)).toEqual([
        "Walker.process is async: ticks do not wait for it, so code after its first await runs between ticks. Keep it synchronous; start loads in ready()",
        "Shooter.physicsProcess is async: ticks do not wait for it, so code after its first await runs between ticks. Keep it synchronous; start loads in ready()",
      ]);
    } finally {
      await g.close();
    }
  });
});
