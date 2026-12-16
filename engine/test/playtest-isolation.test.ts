import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runJob, type Job, type JobResult } from "../src/node/jobs.ts";
import { PKG_ROOT } from "../src/node/paths.ts";
import { glArgs } from "../src/node/renderer.ts";
import { startServer, type Running } from "../src/node/server.ts";

/**
 * Each playtest, run and replay starts in a fresh page: module state, an animation frame loop and storage of one test
 * do not reach the next, a test can give the storage it starts with, and a test's trace replays to any moment of it.
 * The studio's Restart starts a fresh page too.
 */

const FIXTURES = path.join(PKG_ROOT, "test", "fixtures");
type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;

interface NodeState {
  path: string;
  position: number[];
  fields?: Record<string, unknown>;
}

/** A copy of a game folder with a server on it. */
async function open(dir: string) {
  const root = mkdtempSync(path.join(tmpdir(), "draum-isolation-"));
  cpSync(dir, root, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) });
  const server: Running = await startServer({ root });
  const job = (j: JobInput): Promise<JobResult> => runJob({ renderer: server.renderer, root }, { cwd: root, ...j } as Job);
  const trace = (r: JobResult) => JSON.parse(readFileSync(path.join(root, r.files!.find((f) => f.endsWith(".json"))!), "utf8"));
  return { root, server, job, trace, close: () => server.close() };
}

const probe = (nodes: NodeState[], p: string) => nodes.find((n) => n.path === p)!.fields!;

describe("a fresh page per test", () => {
  it("h08_module: both tests see score 10, and inspect --replay of the second test's trace too", async () => {
    const g = await open(path.join(FIXTURES, "habits", "h08_module"));
    try {
      const r = await g.job({ kind: "playtest" });
      expect(r.ok).toBe(true);
      expect(r.text).toContain("✓ first test: fresh game has score 10");
      expect(r.text).toContain("✓ second test: fresh game has score 10 too");
      expect(r.text).toMatch(/\ntime: \d+\.\d\d s, each test in a fresh page\n/);
      const i = await g.job({ kind: "inspect", node: "Probe", replay: path.join(g.root, ".draum", "traces", "test-main-second-test-fresh-game-has-score-10-too.json") });
      expect(i.ok).toBe(true);
      expect(i.text).toContain('input: the test "second test: fresh game has score 10 too" of playtests/main.test.js run again from .draum/traces/test-main-second-test-fresh-game-has-score-10-too.json, to 0.10 s of its start');
      expect(i.text).toContain("replay: matches the recording (1 checkpoint, last at tick 6)");
      expect(i.text).toMatch(/\n {2}scoreSeen 10\n/);
    } finally {
      await g.close();
    }
  });

  it("module state and an animation frame loop of one test do not reach the next; a test gives the storage it starts with", async () => {
    const g = await open(path.join(FIXTURES, "storage"));
    try {
      const r = await g.job({ kind: "playtest" });
      // the first test writes storage and starts a requestAnimationFrame loop; the second finds neither. Module code
      // reads the game's view in both, the first page of the server too
      expect(r.text).toContain("✓ reads the storage the test gives");
      expect(r.text).toContain("✓ starts with empty storage and fresh module state");
      expect(r.text).toContain("✓ two starts");
      expect(r.text).toContain("\n3 passed");
      expect(r.ok).toBe(true);
      const i = await g.job({ kind: "inspect", node: "Probe", replay: path.join(g.root, ".draum", "traces", "test-main-reads-the-storage-the-test-gives.json") });
      expect(i.text).toContain("replay: matches the recording (1 checkpoint, last at tick 30)");
      expect(i.text).toMatch(/\n {2}moduleView "640x360"\n/);
    } finally {
      await g.close();
    }
  });

  describe("what one test leaves in its page does not reach the next", () => {
    /** What a test's page held after a second of game time and a key press (the test logs it as JSON). */
    interface Left {
      readies: number;
      global: string | null;
      timer: number | null;
      key: number | null;
      frame: number | null;
      cookie: string;
      caches: string;
      idb: string;
      boot: number;
      draw: number;
    }
    let text = "";
    let ok = false;
    /** The first test's page, the same after its second start (seed 7), and the second test's page. */
    let first: Left;
    let seven: Left;
    let second: Left;

    beforeAll(async () => {
      const g = await open(path.join(FIXTURES, "storage"));
      try {
        // a node that draws a number as its module loads (the boot stream) and one in ready (the game's seed)
        writeFileSync(
          path.join(g.root, "scripts", "draws.js"),
          [
            "import { Node3D } from 'draum';",
            "",
            "const bootDraw = Math.random();",
            "",
            "export class Draws extends Node3D {",
            "  bootDraw = 0;",
            "  firstDraw = 0;",
            "",
            "  ready() {",
            "    this.bootDraw = bootDraw;",
            "    this.firstDraw = Math.random();",
            "  }",
            "}",
            "",
          ].join("\n"),
        );
        const scene = path.join(g.root, "scenes", "main.scene.js");
        writeFileSync(scene, readFileSync(scene, "utf8").replace("import { Probe } from '../scripts/probe.js';", "import { Probe } from '../scripts/probe.js';\nimport { Draws } from '../scripts/draws.js';").replace("  node(Probe, { name: 'Probe' }),", "  node(Probe, { name: 'Probe' }),\n  node(Draws, { name: 'Draws' }),"));
        // the first test leaves a global, a timer, a listener, a frame loop and saved data behind, and the probe's ready
        // counts in module state; counts on window would show a document an earlier test used
        writeFileSync(
          path.join(g.root, "playtests", "leaks.test.js"),
          [
            "import { test } from 'draum/test';",
            "",
            "const left = async (t) =>",
            "  JSON.stringify({",
            "    readies: t.find('Probe').readies,",
            "    global: window.leftBehind ?? null,",
            "    timer: window.timerRuns ?? null,",
            "    key: window.keydowns ?? null,",
            "    frame: window.frameRuns ?? null,",
            "    cookie: document.cookie,",
            "    caches: (await caches.keys()).join(),",
            "    idb: (await indexedDB.databases()).map((d) => d.name).join(),",
            "    boot: t.find('Draws').bootDraw,",
            "    draw: t.find('Draws').firstDraw,",
            "  });",
            "",
            "test('leaves things behind', async (t) => {",
            "  window.leftBehind = 'yes';",
            "  setInterval(() => (window.timerRuns = (window.timerRuns ?? 0) + 1), 100);",
            "  addEventListener('keydown', () => (window.keydowns = (window.keydowns ?? 0) + 1));",
            "  const loop = () => {",
            "    window.frameRuns = (window.frameRuns ?? 0) + 1;",
            "    requestAnimationFrame(loop);",
            "  };",
            "  requestAnimationFrame(loop);",
            "  document.cookie = 'best=12';",
            "  await caches.open('saves');",
            "  await new Promise((resolve) => (indexedDB.open('saves').onsuccess = (e) => resolve(e.target.result.close())));",
            "  t.key('KeyR');",
            "  await t.wait(1);",
            "  t.log(await left(t));",
            "  await t.start(undefined, { seed: 7 });",
            "  t.log(await left(t));",
            "});",
            "",
            "test('finds none of it', async (t) => {",
            "  t.key('KeyR');",
            "  await t.wait(1);",
            "  t.log(await left(t));",
            "});",
            "",
          ].join("\n"),
        );
        const r = await g.job({ kind: "playtest", files: ["playtests/leaks.test.js"] });
        text = r.text;
        ok = r.ok;
        const left = (name: string): Left[] =>
          (JSON.parse(readFileSync(path.join(g.root, ".draum", "traces", name), "utf8")).logs as { text: string }[]).filter((l) => l.text.startsWith("{")).map((l) => JSON.parse(l.text));
        [first, seven] = left("test-leaks-leaves-things-behind.json");
        [second] = left("test-leaks-finds-none-of-it.json");
      } finally {
        await g.close();
      }
    });

    it("both tests run", () => {
      expect(text).toContain("✓ leaves things behind");
      expect(text).toContain("✓ finds none of it");
      expect(ok).toBe(true);
    });

    it("module state: a count in a script's module starts over in each test's page", () => {
      // the first test's second start is in its own page: the count goes on there
      expect([first.readies, seven.readies, second.readies]).toEqual([1, 2, 1]);
    });

    it("a global the test sets on window", () => {
      expect([first.global, second.global]).toEqual(["yes", null]);
    });

    it("a timer", () => {
      expect(first.timer).toBeGreaterThan(5);
      expect(second.timer).toBeNull();
    });

    it("an event listener", () => {
      expect([first.key, second.key]).toEqual([1, null]);
    });

    it("an animation frame loop", () => {
      expect(first.frame).toBeGreaterThan(30);
      expect(second.frame).toBeNull();
    });

    it("IndexedDB, cookies and Cache Storage", () => {
      expect([first.idb, first.cookie, first.caches]).toEqual(["saves", "best=12", "saves"]);
      expect([second.idb, second.cookie, second.caches]).toEqual(["", "", ""]);
    });

    it("the seed: each test starts with the game's seed and the same boot stream; a test's own seed stays its own", () => {
      expect([second.boot, second.draw]).toEqual([first.boot, first.draw]);
      expect(seven.boot).toBe(first.boot);
      expect(seven.draw).not.toBe(first.draw);
    });
  });

  it("the storage one run writes is empty in the next", async () => {
    const g = await open(path.join(FIXTURES, "storage"));
    try {
      for (let i = 0; i < 2; i++) {
        const fields = probe(g.trace(await g.job({ kind: "run", seconds: 0.5 })).summary.nodes, "Main/Probe");
        expect(fields).toMatchObject({ best: "none", runsBefore: "none", seenBefore: "none", readies: 1, framesAtReady: 0, moduleView: "640x360" });
      }
    } finally {
      await g.close();
    }
  });

  it("a job does not take the page another job booted ahead: it runs the code as it is now", async () => {
    const g = await open(path.join(FIXTURES, "storage"));
    try {
      const file = path.join(g.root, "scripts", "probe.js");
      writeFileSync(file, readFileSync(file, "utf8").replace("  moduleView = '';", "  moduleView = '';\n  version = 1;"));
      // another job's session boots its next page as it starts; the code changes once that page is up
      const other = {};
      await g.server.renderer.session(
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          writeFileSync(file, readFileSync(file, "utf8").replace("version = 1;", "version = 2;"));
        },
        { job: other, spare: true },
      );
      const fields = probe(g.trace(await g.job({ kind: "run", seconds: 0.1 })).summary.nodes, "Main/Probe");
      expect(fields.version).toBe(2);
      g.server.renderer.dropSpare(other);
    } finally {
      await g.close();
    }
  });

  it("a same-origin frame in the page leaves the game's storage alone", async () => {
    const g = await open(path.join(FIXTURES, "storage"));
    try {
      const kept = await g.server.renderer.session((page) =>
        page.evaluate(async () => {
          localStorage.setItem("best", "12");
          const frame = document.createElement("iframe");
          const loaded = new Promise((resolve) => frame.addEventListener("load", resolve));
          frame.src = "/api/gen";
          document.body.append(frame);
          await loaded;
          return localStorage.getItem("best");
        }),
      );
      expect(kept).toBe("12");
    } finally {
      await g.close();
    }
  });

  it("see and inspect --replay --at of a test with two starts show the second start; a renamed test says so", async () => {
    const g = await open(path.join(FIXTURES, "storage"));
    try {
      expect((await g.job({ kind: "playtest", files: ["playtests/starts.test.js"] })).ok).toBe(true);
      const file = path.join(g.root, ".draum", "traces", "test-starts-two-starts.json");
      const input = 'input: the test "two starts" of playtests/starts.test.js run again from .draum/traces/test-starts-two-starts.json, to 1.00 s of start 2 of 2';
      const see = await g.job({ kind: "see", replay: file, at: [1] });
      expect(see.ok).toBe(true);
      expect(see.text).toContain("Storage · scenes/main.scene.js · seed 7\n");
      expect(see.text).toContain(input);
      const inspect = await g.job({ kind: "inspect", node: "Probe", replay: file, at: 1 });
      expect(inspect.text).toContain(input);
      expect(inspect.text).toContain("replay: matches the recording (1 checkpoint, last at tick 60)");
      expect(inspect.text).toMatch(/\n {2}readies 2\n/);
      // the test is renamed after its trace was written
      const tests = path.join(g.root, "playtests", "starts.test.js");
      writeFileSync(tests, readFileSync(tests, "utf8").replace("test('two starts'", "test('two starts, renamed'"));
      const run = await g.job({ kind: "run", replay: file });
      expect(run.ok).toBe(false);
      expect(run.text).toBe('the test "two starts" is not in playtests/starts.test.js any more (tests: two starts, renamed)');
    } finally {
      await g.close();
    }
  });

  it("a test's trace replays to a match when the test changes a field after its last wait; a missing or broken test file says so", async () => {
    const g = await open(path.join(FIXTURES, "storage"));
    try {
      const tests = path.join(g.root, "playtests", "after.test.js");
      const text = "import { test } from 'draum/test';\n\ntest('sets a field after its last wait', async (t) => {\n  await t.wait(1);\n  t.find('Probe').best = 'after';\n});\n";
      writeFileSync(tests, text);
      expect((await g.job({ kind: "playtest", files: ["playtests/after.test.js"] })).ok).toBe(true);
      const file = path.join(g.root, ".draum", "traces", "test-after-sets-a-field-after-its-last-wait.json");
      const inspect = await g.job({ kind: "inspect", node: "Probe", replay: file });
      expect(inspect.text).toContain("replay: matches the recording (2 checkpoints, last at tick 60)");
      // to the trace's end, the test runs to its end as it did: the code after its last wait too
      expect(inspect.text).not.toContain("this is where it ended");
      expect(inspect.text).toMatch(/\n {2}best "after"\n/);
      // to a moment before, the replay holds there
      const before = await g.job({ kind: "inspect", node: "Probe", replay: file, at: 0.5 });
      expect(before.text).toMatch(/\n {2}best "none"\n/);
      rmSync(tests);
      const gone = await g.job({ kind: "run", replay: file });
      expect(gone.ok).toBe(false);
      expect(gone.text).toBe('playtests/after.test.js is not in the game any more: the test "sets a field after its last wait" of .draum/traces/test-after-sets-a-field-after-its-last-wait.json cannot run again');
      writeFileSync(tests, text.replace("await t.wait(1);", "await t.wait(1));"));
      const broken = await g.job({ kind: "see", replay: file });
      expect(broken.ok).toBe(false);
      expect(broken.text).toBe("playtests/after.test.js did not load: SyntaxError: Unexpected token ')'\n  playtests/after.test.js:4:18  Unexpected token");
    } finally {
      await g.close();
    }
  });

  it("sessions in a row load the game again in the same page, its browser process warm, its storage empty and its tab as new", async () => {
    const g = await open(path.join(FIXTURES, "storage"));
    try {
      const contexts = new Set<unknown>();
      const readies: unknown[] = [];
      const kept: string[] = [];
      const tab: [string, number][] = [];
      for (let i = 0; i < 3; i++) {
        await g.server.renderer.session(async (page) => {
          contexts.add(page.context());
          await page.evaluate(() => window.draum!.start({}));
          readies.push(probe((await page.evaluate(() => window.draum!.summary().nodes)) as unknown as NodeState[], "Main/Probe").readies);
          // what the session before kept in cookies, IndexedDB and Cache Storage; then this one keeps some
          kept.push(
            await page.evaluate(async () => {
              const found = [document.cookie, (await caches.keys()).join(), (await indexedDB.databases()).map((d) => d.name).join()].join(" ").trim();
              document.cookie = "best=12";
              await caches.open("saves");
              await new Promise((resolve) => (indexedDB.open("saves").onsuccess = (e) => resolve((e.target as IDBOpenDBRequest).result.close())));
              return found;
            }),
          );
          // what a tab keeps across its documents: window.name and the history
          tab.push(await page.evaluate(() => [window.name, history.length] as [string, number]));
          await page.evaluate(() => (window.name = "kept"));
        });
      }
      expect(contexts.size).toBe(1);
      // a new document each time: module state starts over, and the storage is empty
      expect(readies).toEqual([1, 1, 1]);
      expect(kept).toEqual(["", "", ""]);
      expect(tab).toEqual([tab[0], tab[0], tab[0]]);
      expect(tab[0][0]).toBe("");
    } finally {
      await g.close();
    }
  });

  it("a game that keeps a flag in window.name repeats in check", async () => {
    const g = await open(path.join(FIXTURES, "crypto_repeat"));
    try {
      const file = path.join(g.root, "scripts", "probe.js");
      writeFileSync(file, "import { Node3D } from 'draum';\n\nexport class Probe extends Node3D {\n  returning = false;\n\n  ready() {\n    this.returning = window.name === 'played';\n    window.name = 'played';\n  }\n}\n");
      const r = await g.job({ kind: "check" });
      expect(r.text).toContain("\nrepeatable: yes (");
    } finally {
      await g.close();
    }
  });

  it("after the browser goes away, the next session starts it again", async () => {
    const g = await open(path.join(FIXTURES, "storage"));
    try {
      const readies = async () => g.server.renderer.session(async (page) => {
        await page.evaluate(() => window.draum!.start({}));
        return probe((await page.evaluate(() => window.draum!.summary().nodes)) as unknown as NodeState[], "Main/Probe").readies;
      }, { job: g, spare: true });
      // two pages idle: the one used and the spare
      expect(await readies()).toBe(1);
      expect(await readies()).toBe(1);
      g.server.renderer.dropSpare(g);
      await (g.server.renderer as unknown as { browser: Browser }).browser.close();
      for (let i = 0; i < 3; i++) expect(await readies()).toBe(1);
    } finally {
      await g.close();
    }
  });

  it("a test that steps one tick at a time costs about what one step of all the ticks costs (chest-run)", async () => {
    const g = await open(path.join(PKG_ROOT, "examples", "chest-run"));
    try {
      const text = "import { test } from 'draum/test';\n\ntest('one tick at a time', async (t) => {\n  for (let i = 0; i < 1200; i++) await t.ticks(1);\n});\n\ntest('all at once', async (t) => {\n  await t.ticks(1200);\n});\n";
      writeFileSync(path.join(g.root, "playtests", "zz_steps.test.js"), text);
      const ms = await g.server.renderer.session(async (page) => {
        await page.evaluate(() => window.draum!.loadTests("playtests/zz_steps.test.js"));
        const out: [number, number][] = [];
        for (let i = 0; i < 5; i++) {
          const one = await page.evaluate(() => window.draum!.runTest("one tick at a time", 0));
          const all = await page.evaluate(() => window.draum!.runTest("all at once", 1));
          expect([one.tick, all.tick]).toEqual([1200, 1200]);
          out.push([one.ms, all.ms]);
        }
        return out;
      });
      const median = (x: number[]) => [...x].sort((a, b) => a - b)[2];
      const ratio = median(ms.map((m) => m[0])) / median(ms.map((m) => m[1]));
      console.log(`chest-run: 1200 t.ticks(1) take ${ratio.toFixed(2)} times one t.ticks(1200)`);
      expect(ratio).toBeLessThan(1.6);
    } finally {
      await g.close();
    }
  });

  it("chest-run's playtests print their wall time", async () => {
    const g = await open(path.join(PKG_ROOT, "examples", "chest-run"));
    try {
      await g.job({ kind: "run", seconds: 0.1 });
      const r = await g.job({ kind: "playtest" });
      expect(r.ok).toBe(true);
      const time = Number(r.text.match(/\ntime: (\d+\.\d\d) s, each test in a fresh page\n/)![1]);
      console.log(`chest-run playtest: ${time} s`);
      // loose: about 0.3 s a test on a laptop
      expect(time).toBeLessThan(15);
    } finally {
      await g.close();
    }
  });
});

describe("the studio's Restart", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch({ args: glArgs() });
  });
  afterAll(async () => {
    await browser?.close();
  });

  /** The studio on a game, once its game page runs. */
  async function studio(server: Running): Promise<Page> {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.url);
    await page.waitForFunction(() => ((document.querySelector(".game iframe.live") as HTMLIFrameElement | null)?.contentWindow?.draum?.status().tick ?? 0) > 0, null, { timeout: 30_000 });
    return page;
  }
  /** The live game page's window.draum, in the studio. */
  const live = <T>(page: Page, fn: string): Promise<T> =>
    page.evaluate((src) => new Function("a", `return (${src})(a)`)((document.querySelector(".game iframe.live") as HTMLIFrameElement).contentWindow!.draum!), fn) as Promise<T>;
  /** Clicks Restart and waits for a new game page to run. */
  async function restart(page: Page) {
    const before = await page.evaluate(() => (document.querySelector(".game iframe.live") as HTMLIFrameElement).src);
    await page.click('header button[aria-label="Restart"]');
    await page.waitForFunction(
      (src) => {
        const f = document.querySelector(".game iframe.live") as HTMLIFrameElement | null;
        return document.querySelectorAll(".game iframe").length === 1 && !!f && f.src !== src && (f.contentWindow?.draum?.status().tick ?? 0) > 0;
      },
      before,
      { timeout: 30_000 },
    );
  }

  it("h08_module restarted from the studio shows the score draum run shows", async () => {
    const g = await open(path.join(FIXTURES, "habits", "h08_module"));
    try {
      const page = await studio(g.server);
      // the probe starts its level over twice (score 20, then 30) in the same page
      await page.waitForFunction(() => ((document.querySelector(".game iframe.live") as HTMLIFrameElement).contentWindow!.draum!.status().tick ?? 0) > 45, null, { timeout: 30_000 });
      expect(await live<string[]>(page, "(a) => a.summary().prints.map((p) => p.text)")).toEqual(["ready at 0.00 score 10 lives 2 killed 0.0", "ready at 0.25 score 20 lives 1 killed 0.0,0.3", "ready at 0.50 score 30 lives 0 killed 0.0,0.3,0.5"]);
      await restart(page);
      expect((await live<string[]>(page, "(a) => a.summary().prints.map((p) => p.text)"))[0]).toBe("ready at 0.00 score 10 lives 2 killed 0.0");
      const run = await g.job({ kind: "run", seconds: 0.1 });
      expect(run.text).toContain("ready at 0.00 score 10 lives 2 killed 0.0");
      await page.close();
    } finally {
      await g.close();
    }
  });

  it("chest-run restarted from the studio plays, and the keys reach it", async () => {
    const g = await open(path.join(PKG_ROOT, "examples", "chest-run"));
    try {
      const page = await studio(g.server);
      await restart(page);
      const x = () => live<number>(page, "(a) => a.summary().nodes.find((n) => n.path === 'Level/Player').position[0]");
      const status = await live<{ hold: boolean }>(page, "(a) => a.status()");
      expect(status.hold).toBe(false);
      const t0 = await live<number>(page, "(a) => a.status().tick");
      await page.waitForTimeout(200);
      expect(await live<number>(page, "(a) => a.status().tick")).toBeGreaterThan(t0);
      const start = await x();
      await page.keyboard.down("KeyD");
      await page.waitForTimeout(600);
      await page.keyboard.up("KeyD");
      expect((await x()) - start).toBeGreaterThan(1);
      await page.close();
    } finally {
      await g.close();
    }
  });
});
