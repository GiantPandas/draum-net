import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { runJob, type Job, type JobResult } from "../src/node/jobs.ts";
import { PKG_ROOT } from "../src/node/paths.ts";
import { glArgs } from "../src/node/renderer.ts";
import { startServer, type Running } from "../src/node/server.ts";

/**
 * One game clock, on copies of test/fixtures/habits: performance.now, Date, setTimeout, setInterval,
 * requestAnimationFrame, tree.after and THREE.Clock follow ticks in a run, a playtest, through a pause, in any chunking
 * of the steps, and in live play in a dev page.
 */

const FIXTURES = path.join(PKG_ROOT, "test", "fixtures", "habits");
type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;

interface Summary {
  ticks: number;
  prints: { t: number; text: string }[];
  errors: { message: string; at?: string; count: number; during?: string }[];
  samples: { t: number; values: Record<string, unknown> }[];
  nodes: { path: string; fields?: Record<string, unknown> }[];
  [k: string]: unknown;
}

/** A copy of a fixture game with a server on it. */
async function open(name: string) {
  const root = mkdtempSync(path.join(tmpdir(), `draum-${name}-`));
  cpSync(path.join(FIXTURES, name), root, { recursive: true });
  const server: Running = await startServer({ root });
  const job = (j: JobInput): Promise<JobResult> => runJob({ renderer: server.renderer, root }, { cwd: root, ...j } as Job);
  /** The summary in a run's trace file. */
  const summary = (r: JobResult): Summary => {
    const file = r.files!.find((f) => f.endsWith(".json"))!;
    return JSON.parse(readFileSync(path.join(root, file), "utf8")).summary;
  };
  return { root, server, job, summary, close: () => server.close() };
}

/** A summary without what wall time decides. */
const steady = (s: Summary) => {
  const { wallMs: _w, perf: _p, render: _r, frames: _f, ...rest } = s;
  return rest;
};

const last = (s: Summary) => s.samples.at(-1)!.values;

/** A node's values after `seconds` of a run in a game page (exact: trace samples are rounded). */
function valuesAt(g: { server: Running }, seconds: number, name: string, keys: string[]) {
  return g.server.renderer.session((page) =>
    page.evaluate(
      async ([s, n, ks]) => {
        const a = window.draum!;
        await a.start({});
        await a.advance(s);
        const node = a.engine.tree!.find(n) as unknown as Record<string, unknown>;
        return Object.fromEntries(ks.map((k) => [k, k === "x" ? (node as unknown as { position: { x: number } }).position.x : node[k]]));
      },
      [seconds, name, keys] as const,
    ),
  );
}
const fields = (s: Summary, p: string) => s.nodes.find((n) => n.path === p)!.fields!;

describe("timers", () => {
  it("h01: setTimeout and setInterval fire on ticks in a run and in a playtest", async () => {
    const g = await open("h01_timeout");
    try {
      const r = await g.job({ kind: "run", seconds: 3, trace: ["Probe.position.x", "Probe.position.y", "Probe.intervalCount"] });
      expect(r.ok).toBe(true);
      const s = g.summary(r);
      expect(last(s)).toEqual({ "Probe.position.x": 5.5, "Probe.position.y": 4, "Probe.intervalCount": 11 });
      expect(s.prints.map((p) => p.text)).toEqual(["setTimeout(1000) fired at game time 1.000"]);
      const t = await g.job({ kind: "playtest" });
      expect(t.ok).toBe(true);
      expect(t.text).toContain("1 passed");
    } finally {
      await g.close();
    }
  });

  it("h02: performance.now and Date.now are game time, the same in every run", async () => {
    const g = await open("h02_time");
    try {
      const runs: Summary[] = [];
      for (let i = 0; i < 3; i++) runs.push(g.summary(await g.job({ kind: "run", seconds: 5, trace: ["Probe.elapsedWall", "Probe.elapsedDate", "Probe.shots"] })));
      expect(steady(runs[1])).toEqual(steady(runs[0]));
      expect(steady(runs[2])).toEqual(steady(runs[0]));
      // the last process() is at tick 299: 299/60 s; one shot every 13 ticks (13 × 16.7 ms > 200 ms)
      expect(last(runs[0])).toEqual({ "Probe.elapsedWall": 4.983, "Probe.elapsedDate": 4.983, "Probe.shots": 23 });
      const v = await valuesAt(g, 5, "Probe", ["elapsedWall", "elapsedDate", "shots"]);
      expect(v.elapsedWall).toBe(4.9833);
      // Date.now() is EPOCH + game ms: a large number, so the difference is close to the ms only
      expect(v.elapsedDate).toBeCloseTo(299 / 60, 6);
      expect(v.shots).toBe(23);
    } finally {
      await g.close();
    }
  });

  it("h05: a requestAnimationFrame loop runs once a tick", async () => {
    const g = await open("h05_raf");
    try {
      const s = g.summary(await g.job({ kind: "run", seconds: 5, trace: ["Probe.rafFrames"] }));
      expect(last(s)["Probe.rafFrames"]).toBe(300);
    } finally {
      await g.close();
    }
  });

  it("h10: THREE.Clock follows game time", async () => {
    const g = await open("h10_clock");
    try {
      const s = g.summary(await g.job({ kind: "run", seconds: 5, trace: ["Probe.position.x", "Probe.elapsedClock"] }));
      expect(last(s)).toEqual({ "Probe.position.x": 9.967, "Probe.elapsedClock": 4.983 });
      const v = await valuesAt(g, 5, "Probe", ["x", "elapsedClock"]);
      expect(v.x).toBeCloseTo((2 * 299) / 60, 9);
      expect(v.elapsedClock).toBe(4.9833);
    } finally {
      await g.close();
    }
  });

  it("owners: a timer set after an await keeps its node's lifetime and pause; a root child that is no autoload, a freed node and a cancelled frame stop", async () => {
    const g = await open("owners");
    try {
      const s = g.summary(await g.job({ kind: "run", seconds: 4, trace: ["Spinner.frames"] }));
      expect(s.errors).toEqual([]);
      // the autoload's sleep loop goes on past the scene change at 1 s, and waits through the pause from 2 s to 3 s
      expect(fields(s, "Beat").sleeps).toEqual([16, 32, 48, 64, 80, 96, 112, 188, 204, 220, 236]);
      // a node with processMode 'always' sleeps on through the pause; a pausable one waits
      expect(fields(s, "B/Blink").sleeps).toEqual([76, 92, 108, 124, 140, 156, 172, 188, 204, 220, 236]);
      expect(fields(s, "B/Nap").sleeps).toEqual([76, 92, 108, 184, 200, 216, 232]);
      // the bullet's interval ran at 0.1 s and 0.2 s, until it freed itself; the timers set for the freed bomb never ran
      expect(fields(s, "B/Tally")).toEqual({ bullet: 2, intervals: 0, frames: 0, afters: 0 });
      // Director's frame at tick 30 cancels Spinner's frame of that tick
      expect(s.samples.slice(0, 3).map((x) => x.values["Spinner.frames"])).toEqual([0, 30, 30]);
    } finally {
      await g.close();
    }
  });

  it("cold_tla: top-level await on fetch and setTimeout still boots (the browser's own before the first start)", async () => {
    const g = await open("cold_tla");
    try {
      const r = await g.job({ kind: "run", seconds: 1 });
      expect(r.ok).toBe(true);
      const s = g.summary(r);
      expect(s.errors).toEqual([]);
      expect(s.prints.map((p) => p.text)).toEqual([expect.stringMatching(/^tla ui\.html chars \d+ timer at \d+$/)]);
    } finally {
      await g.close();
    }
  });
});

describe("playtests", () => {
  it("a test that waits for game time outside t.* fails within seconds; one that awaits a load gets it", async () => {
    const g = await open("h11_fetch");
    try {
      writeFileSync(
        path.join(g.root, "playtests", "main.test.js"),
        `import { test } from 'draum/test';
test('waits with setTimeout', async (t) => {
  await t.wait(0.5);
  await new Promise((r) => setTimeout(r, 50));
  t.log('after the setTimeout');
});
test('reads a data file', async (t) => {
  await t.wait(0.5);
  const d = await (await fetch('data/level.json')).json();
  t.expect(d.spawn.length).toBe(3);
  await t.wait(0.5);
  t.expect(t.tick).toBe(60);
});
`,
      );
      const started = Date.now();
      const r = await g.job({ kind: "playtest" });
      expect(Date.now() - started).toBeLessThan(20_000);
      expect(r.ok).toBe(false);
      expect(r.text).toContain("1 passed, 1 failed");
      expect(r.text).toMatch(/✗ waits with setTimeout[^\n]*\n\s+the test is waiting for game time, which moves only in t\.wait, t\.ticks and t\.until\. A setTimeout or requestAnimationFrame in a test is on game time too: wait with await t\.wait\(seconds\), or with await t\.until\(fn\) for a condition\n/);
      expect(r.text).toContain("✓ reads a data file");
    } finally {
      await g.close();
    }
  });
});

describe("pause", () => {
  it("pausable timers, intervals, tree.after and frames wait 1 s and never burst; those of 'always' nodes keep going", async () => {
    const g = await open("pause_timers");
    try {
      const r = await g.server.renderer.session((page) =>
        page.evaluate(async () => {
          const a = window.draum!;
          await a.start({});
          await a.advance(3);
          const of = (name: string) => {
            const n = a.engine.tree!.find(name) as unknown as { timeoutAt: number; afterAt: number; intervals: number[]; frames: number[]; processed: number };
            return { timeoutAt: n.timeoutAt, afterAt: n.afterAt, intervals: n.intervals, frames: n.frames, processed: n.processed };
          };
          return { pausable: of("Pausable"), always: of("Always"), activeTick: a.engine.tree!.activeTick, tick: a.engine.tree!.tick };
        }),
      );
      // paused from the tick at 1 s (60) to the tick at 2 s (120): ticks 61 to 120 do not count for pausable nodes
      expect(r.tick).toBe(180);
      expect(r.activeTick).toBe(120);
      const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
      expect(r.pausable).toEqual({
        timeoutAt: 150,
        afterAt: 150,
        intervals: [15, 30, 45, 60, 135, 150, 165],
        frames: [...range(0, 60), ...range(121, 179)],
        processed: 120,
      });
      expect(r.always).toEqual({
        timeoutAt: 90,
        afterAt: 90,
        intervals: [15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165],
        frames: range(0, 179),
        processed: 180,
      });
    } finally {
      await g.close();
    }
  });
});

describe("chunking", () => {
  /** The state of a run: its summary without wall time, every node's own values, the random numbers used, the recording. */
  const chunked = (name: string) =>
    open(name).then(async (g) => {
      try {
        return await g.server.renderer.session((page) =>
          page.evaluate(async () => {
            const a = window.draum!;
            const state = () => {
              const t = a.engine.tree!;
              const { wallMs: _w, perf: _p, render: _r, frames: _f, ...summary } = a.summary();
              const nodes: Record<string, unknown> = {};
              const plain = (v: unknown) => v === null || typeof v !== "object";
              t.root.traverse((o) => {
                const own: Record<string, unknown> = { position: o.position.toArray() };
                // ids and uuids are the object's, not the game's: a new start makes new ones
                for (const [k, v] of Object.entries(o)) if (!k.startsWith("_") && k !== "id" && k !== "uuid" && (plain(v) || (Array.isArray(v) && v.every(plain)))) own[k] = v;
                nodes[`${o.name}#${o.type}`] = own;
              });
              return JSON.parse(JSON.stringify({ summary, nodes, draws: t.random.draws, recording: a.recording() }));
            };
            await a.start({});
            await a.advance(5);
            const whole = state();
            await a.start({});
            for (let i = 0; i < 300; i++) await a.advance(1 / 60);
            const steps = state();
            // as see --at 1,2,3,5 does: to each time, then a frame
            await a.start({});
            for (const at of [1, 2, 3, 5]) {
              await a.advanceTo(at);
              await a.render(0.25);
            }
            const seen = state();
            return { whole, steps, seen };
          }),
        );
      } finally {
        await g.close();
      }
    });

  for (const name of ["pause_timers", "loads", "h17_live"]) {
    it(`${name}: advance(5), 300 × advance(1/60) and see --at 1,2,3,5 end in the same state`, async () => {
      const r = await chunked(name);
      expect(r.whole.summary.ticks).toBe(300);
      expect(r.steps).toEqual(r.whole);
      expect(r.seen).toEqual(r.whole);
    });
  }
});

describe("busy-wait", () => {
  it("a loop that waits on performance.now() is reported once, and the run goes on", async () => {
    const g = await open("busy_wait");
    try {
      const r = await g.job({ kind: "run", seconds: 2 });
      const s = g.summary(r);
      expect(s.ticks).toBe(120);
      expect(s.errors).toHaveLength(1);
      expect(s.errors[0]).toMatchObject({
        message: "performance.now() is game time and does not move inside a tick, so this loop never ends. Wait with this.after(seconds, fn), setTimeout or a Timer node",
        at: expect.stringMatching(/^scripts\/probe\.js:8:\d+$/),
        during: "process",
        count: 120,
      });
      expect(fields(s, "World/Counter")).toMatchObject({ ticks: 120 });
    } finally {
      await g.close();
    }
  });
});

describe("live", () => {
  it("h17_live in a dev page: timers, fetch, frames and performance.now follow the ticks", async () => {
    const g = await open("h17_live");
    const browser = await chromium.launch({ args: glArgs() });
    try {
      const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
      await page.goto(`${g.server.url}/play.html?mode=dev`);
      // the HUD is written every 6 ticks; about 3.5 s of play
      const handle = await page.waitForFunction(
        () => {
          const text = document.querySelector("#log")?.textContent ?? "";
          const tick = Number(/tick (\d+)/.exec(text)?.[1] ?? -1);
          return tick >= 180 ? text : null;
        },
        null,
        { timeout: 30_000 },
      );
      const text = (await handle.jsonValue()) as string;
      const tick = Number(/tick (\d+)/.exec(text)![1]);
      expect(text).toContain("setTimeout(1000) fired at tick 60");
      expect(text).toContain("fetch resolved at tick 0");
      expect(text).toContain(`rAF frames ${tick}`);
      expect(text).toContain(`performance.now elapsed ${(tick / 60).toFixed(2)}`);
    } finally {
      await browser.close();
      await g.close();
    }
  });
});
