import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { InputEvent } from "../src/engine/input.ts";
import type { Recording } from "../src/engine/page.ts";
import { runJob, type Job, type JobResult } from "../src/node/jobs.ts";
import { PKG_ROOT } from "../src/node/paths.ts";
import { glArgs } from "../src/node/renderer.ts";
import { startServer, type Running } from "../src/node/server.ts";

/**
 * A replay rebuilds what happened: the device entries of a recording's last tick, an advance split at a tick, the code
 * after an await in a key listener, pointer lock in the studio's replay to here, and a person's events while the
 * studio holds the game or replays. Also inspect's list of names when a node is not found, and the hash timeline of a
 * dev page's replay.
 */

const FIXTURES = path.join(PKG_ROOT, "test", "fixtures");
type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;

interface NodeState {
  path: string;
  position: number[];
  fields?: Record<string, unknown>;
}

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ args: glArgs() });
});
afterAll(async () => {
  await browser?.close();
});

/** A copy of a fixture game with a server on it. */
async function open(fixture: string) {
  const root = mkdtempSync(path.join(tmpdir(), "draum-fidelity-"));
  cpSync(path.join(FIXTURES, fixture), root, { recursive: true });
  const server: Running = await startServer({ root });
  const job = (j: JobInput): Promise<JobResult> => runJob({ renderer: server.renderer, root }, { cwd: root, ...j } as Job);
  /** The trace file a job wrote. */
  const trace = (r: JobResult) => JSON.parse(readFileSync(path.join(root, r.files!.find((f) => f.endsWith(".json"))!), "utf8"));
  /** A recording as a file in the game folder, for --replay. */
  let n = 0;
  const file = (rec: Recording) => {
    const f = path.join(root, `rec-${++n}.json`);
    writeFileSync(f, JSON.stringify(rec));
    return f;
  };
  /** A game page of this server: dev (held boots without starting) or headless. */
  const page = async (mode: "dev" | "dev-held" | "headless"): Promise<Page> => {
    const p = await browser.newPage({ viewport: { width: 640, height: 360 } });
    await p.goto(`${server.url}/play.html?mode=${mode === "headless" ? "headless" : "dev"}${mode === "dev-held" ? "&held=1" : ""}`);
    expect(await p.evaluate(() => window.draumReady)).toMatchObject({ ok: true });
    return p;
  };
  return { root, server, job, trace, file, page, close: () => server.close() };
}

const node = (nodes: NodeState[], p: string) => nodes.find((n) => n.path === p)!;
/** The Probe's log of the replay_fidelity fixture, from a run's trace. */
const logOf = (trace: { summary: { nodes: NodeState[] } }) => node(trace.summary.nodes, "Main/Probe").fields!.log;

/** In a page: replays a recording with window.draum.replay (live hands over to the devices), then the nodes. */
function pageReplay(page: Page, rec: Recording, live: boolean) {
  return page.evaluate(
    async ([r, l]) => {
      const a = window.draum!;
      await a.replay(r, l);
      return a.summary().nodes as unknown as NodeState[];
    },
    [rec, live] as const,
  );
}

/** A run of replay_fidelity with KeyQ down at tick 21, where the load started at tick 20 arrives, and up at tick 27. */
async function keyAndLoad(g: Awaited<ReturnType<typeof open>>) {
  const t = g.trace(await g.job({ kind: "run", seconds: 1, input: { press: [{ action: "key:KeyQ", at: 0.35 }] } }));
  const rec = t.recording as Recording;
  expect(logOf(t)).toBe("down KeyQ 21; after-await KeyQ; load 21; up KeyQ 27; ");
  expect(rec.input).toEqual([
    [21, "key:KeyQ", 1],
    [21, "io", 1],
    [27, "key:KeyQ", 0],
  ]);
  return rec;
}

/**
 * A person's events in a dev page held at boot while it replays a long recording of input_raw (KeyQ pressed every
 * 0.05 s for a minute): `act` makes one, again while the replay runs (at most 10). Gives the trusted events of `type`
 * the page got, each marked whether the replay still ran then, and the nodes and the recording at the replay's end.
 */
async function duringReplay(type: "keydown" | "mousemove", live: boolean, act: (page: Page, i: number) => Promise<void>) {
  const g = await open("input_raw/game");
  try {
    const press = Array.from({ length: 1200 }, (_, i) => ({ action: "key:KeyQ", at: 0.1 + i * 0.05, for: 0.02 }));
    const rec = g.trace(await g.job({ kind: "run", seconds: 61, input: { press } })).recording as Recording;
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
    await page.addInitScript((t) => {
      const w = window as unknown as { replaying: boolean; seen: { code: string; during: boolean }[] };
      w.replaying = false;
      w.seen = [];
      window.addEventListener(t, (e) => void (e.isTrusted && w.seen.push({ code: (e as KeyboardEvent).code ?? "", during: w.replaying })), { capture: true });
    }, type);
    await page.goto(`${g.server.url}/play.html?mode=dev&held=1`);
    expect(await page.evaluate(() => window.draumReady)).toMatchObject({ ok: true });
    await page.evaluate(
      ([r, l]) => {
        const w = window as unknown as { replaying: boolean; done: Promise<unknown> };
        w.replaying = true;
        // the state as the replay ends, before a person's next event
        w.done = window.draum!.replay(r, l).then(() => {
          w.replaying = false;
          const a = window.draum!;
          return { nodes: a.summary().nodes, rec: a.recording() };
        });
      },
      [rec, live] as const,
    );
    const replaying = () => page.evaluate(() => (window as unknown as { replaying: boolean }).replaying);
    for (let i = 0; i < 10 && (await replaying()); i++) await act(page, i);
    const out = await page.evaluate(async () => {
      const w = window as unknown as { done: Promise<object>; seen: { code: string; during: boolean }[] };
      return { ...(await w.done), seen: w.seen };
    });
    await page.close();
    return out as { nodes: NodeState[]; rec: Recording; seen: { code: string; during: boolean }[] };
  } finally {
    await g.close();
  }
}

describe("replay fidelity", () => {
  it("1: the device entries at a recording's last tick reach the game, in run --replay and in a dev page's replay", async () => {
    const g = await open("replay_fidelity");
    try {
      const rec = await keyAndLoad(g);
      // the recording ends at tick 27, as when a code change reloads the studio's page right after the key came up;
      // and at tick 21, where the key went down and the load arrived
      for (const [ticks, want] of [
        [27, "down KeyQ 21; after-await KeyQ; load 21; up KeyQ 27; "],
        [21, "down KeyQ 21; after-await KeyQ; load 21; "],
      ] as const) {
        const cut: Recording = { ...rec, ticks, input: rec.input.filter(([tick]) => tick <= ticks), hashes: undefined };
        expect(logOf(g.trace(await g.job({ kind: "run", replay: g.file(cut) })))).toBe(want);
        const page = await g.page("dev-held");
        expect(node(await pageReplay(page, cut, false), "Main/Probe").fields!.log).toBe(want);
        await page.close();
      }
    } finally {
      await g.close();
    }
  });

  it("2: an advance split at a tick with a key and a load gives them in the order of one advance", async () => {
    const g = await open("replay_fidelity");
    try {
      const rec = await keyAndLoad(g);
      const play = async (steps: number[]) => {
        const page = await g.page("headless");
        const log = await page.evaluate(
          async ([r, s]) => {
            const a = window.draum!;
            await a.start({ scene: r.scene, seed: r.seed, input: r.input, ticks: r.ticks, io: r.io });
            for (const n of s) await a.advance(n / r.tickRate);
            return (a.summary().nodes as unknown as NodeState[]).find((x) => x.path === "Main/Probe")!.fields!.log;
          },
          [rec, steps] as const,
        );
        await page.close();
        return log;
      };
      const one = await play([60]);
      expect(one).toBe("down KeyQ 21; after-await KeyQ; load 21; up KeyQ 27; ");
      expect(await play([21, 39])).toBe(one);
      expect(await play([20, 1, 39])).toBe(one);
    } finally {
      await g.close();
    }
  });

  it("3: the code after an await in a keydown listener runs before the keyup of the same tick, live and in a replay", async () => {
    const g = await open("replay_fidelity");
    try {
      // live, a browser runs the listener's code after the await before it dispatches the keyup
      const live = await g.page("dev");
      await live.waitForFunction(() => (window.draum?.status().tick ?? 0) > 25, null, { timeout: 30_000 });
      await live.keyboard.down("KeyQ");
      await live.keyboard.up("KeyQ");
      const liveLog = String(node((await live.evaluate(() => window.draum!.summary().nodes)) as unknown as NodeState[], "Main/Probe").fields!.log);
      expect(liveLog).toMatch(/^load \d+; down KeyQ \d+; after-await KeyQ; up KeyQ \d+; $/);
      await live.close();
      // a replay where the keydown and the keyup are in one tick
      const rec = await keyAndLoad(g);
      const tap: Recording = { ...rec, input: [[21, "key:KeyQ", 1], [21, "key:KeyQ", 0], [21, "io", 1]] as InputEvent[], hashes: undefined };
      const want = "down KeyQ 21; after-await KeyQ; up KeyQ 21; load 21; ";
      expect(logOf(g.trace(await g.job({ kind: "run", replay: g.file(tap) })))).toBe(want);
      const page = await g.page("dev-held");
      expect(node(await pageReplay(page, tap, false), "Main/Probe").fields!.log).toBe(want);
      await page.close();
    } finally {
      await g.close();
    }
  });

  it("4: a replay in a dev page keeps the recorded pointer lock, and the handover ends it with a pointerlockchange", async () => {
    const g = await open("input_raw/game");
    try {
      const r = await g.job({ kind: "playtest", grep: "pointer lock" });
      expect(r.text).toContain("1 passed");
      const test = JSON.parse(readFileSync(path.join(g.root, ".draum", "traces", "test-input-a-mouse-move-under-pointer-lock-turns-the-camera.json"), "utf8"));
      const rec = test.recording as Recording;
      expect(rec.input.some(([, name, v]) => name === "pointer:lock" && v === 1)).toBe(true);
      const headless = node(g.trace(await g.job({ kind: "run", replay: g.file(rec) })).summary.nodes, "World/Probe").fields!;
      expect(headless.locked).toBe(true);
      expect(headless.yaw).toBeCloseTo(-0.2, 6);
      // the replay alone, as run --replay runs it
      const held = await g.page("dev-held");
      expect(node(await pageReplay(held, rec, false), "World/Probe").fields).toMatchObject({ locked: true, yaw: headless.yaw });
      await held.close();
      // the studio's replay to here: the camera is where the recording left it, and the game sees the lock end
      const handover = await g.page("dev-held");
      const after = node(await pageReplay(handover, rec, true), "World/Probe").fields!;
      expect(after.yaw).toBe(headless.yaw);
      expect(after.locked).toBe(false);
      expect(await handover.evaluate(() => document.pointerLockElement)).toBeNull();
      await handover.close();
    } finally {
      await g.close();
    }
  });

  it("5: a person's keys while the studio holds the game are recorded at the tick about to run, and replay the same", async () => {
    const g = await open("input_raw/game");
    try {
      const page = await g.page("dev");
      await page.waitForFunction(() => (window.draum?.status().tick ?? 0) > 10, null, { timeout: 30_000 });
      await page.evaluate(() => window.draum!.setHold(true));
      // KeyR starts the level over from the game's own keydown listener; KeyD moves the Mover while it is down
      await page.keyboard.press("KeyR");
      await page.keyboard.down("KeyD");
      await page.evaluate(() => window.draum!.setHold(false));
      await page.waitForTimeout(300);
      await page.keyboard.up("KeyD");
      await page.waitForTimeout(100);
      const live = await page.evaluate(() => {
        const a = window.draum!;
        a.setHold(true);
        return { nodes: a.summary().nodes as unknown as NodeState[], rec: a.recording() };
      });
      await page.close();
      expect(node(live.nodes, "World/Probe").fields!.readyCount).toBe(2);
      expect(node(live.nodes, "World/Mover").position[0]).toBeGreaterThan(0.3);
      const replayed = g.trace(await g.job({ kind: "run", replay: g.file(live.rec) }));
      expect(replayed.summary.errors).toEqual([]);
      expect(replayed.summary.nodes).toEqual(live.nodes);
    } finally {
      await g.close();
    }
  });

  it("5: in the studio's Edit mode the keydowns the editor keeps from the game are not recorded, and the keyups that reach it are", async () => {
    const g = await open("input_raw/game");
    try {
      const page = await g.page("dev");
      await page.waitForFunction(() => (window.draum?.status().tick ?? 0) > 10, null, { timeout: 30_000 });
      await page.keyboard.down("KeyD");
      await page.waitForTimeout(100);
      await page.evaluate(() => window.draum!.editor!.enable());
      // KeyR would start the level over and KeyE would show in the key log, had the game got them
      await page.keyboard.press("KeyR");
      await page.keyboard.press("KeyE");
      await page.keyboard.up("KeyD");
      await page.evaluate(() => window.draum!.editor!.disable());
      await page.waitForTimeout(300);
      const live = await page.evaluate(() => {
        const a = window.draum!;
        a.setHold(true);
        return { nodes: a.summary().nodes as unknown as NodeState[], rec: a.recording() };
      });
      await page.close();
      const keyLog = String(node(live.nodes, "World/Probe").fields!.keyLog);
      expect(keyLog).toMatch(/^down KeyD d \d+; up KeyR (\d+); up KeyE \1; up KeyD \1; $/);
      expect(node(live.nodes, "World/Probe").fields!.readyCount).toBe(1);
      expect(live.rec.input.filter(([, name]) => String(name).startsWith("key:")).map(([, name, v]) => [name, v])).toEqual([
        ["key:KeyD", 1],
        ["key:KeyR", 0],
        ["key:KeyE", 0],
        ["key:KeyD", 0],
      ]);
      const replayed = await g.job({ kind: "run", replay: g.file(live.rec) });
      expect(replayed.text).toMatch(/\nreplay: matches the recording \(\d+ checkpoints?, last at tick \d+\)\n/);
      expect(g.trace(replayed).summary.nodes).toEqual(live.nodes);
    } finally {
      await g.close();
    }
  });

  it("5: a person's keys while a replay runs in a dev page reach neither the game nor the recording", async () => {
    const codes = ["KeyE", "KeyT", "KeyY", "KeyU", "KeyI", "KeyO", "KeyP", "KeyZ", "KeyX", "KeyC"];
    const out = await duringReplay("keydown", true, (page, i) => page.keyboard.press(codes[i]));
    const during = out.seen.filter((e) => e.during).map((e) => e.code);
    expect(during.length).toBeGreaterThan(0);
    const keyLog = String(node(out.nodes, "World/Probe").fields!.keyLog);
    expect(keyLog).toContain("down KeyQ");
    for (const code of during) {
      expect(keyLog).not.toContain(code);
      expect(out.rec.input.some(([, name]) => name === `key:${code}`)).toBe(false);
    }
  });

  it("5: a person's mouse moves while a replay runs in a dev page do not reach the game", async () => {
    const out = await duringReplay("mousemove", false, (page, i) => page.mouse.move(100 + i * 30, 150 + i * 5));
    expect(out.seen.some((e) => e.during)).toBe(true);
    const probe = node(out.nodes, "World/Probe").fields!;
    expect([probe.moves, probe.movedX]).toEqual([0, 0]);
  });

  it("6: inspect's names when a node is not found leave out raw objects and tree.scene", async () => {
    const raw = await open("habits/verify_portcam");
    try {
      const r = await raw.job({ kind: "inspect", node: "Nope", at: 0.5 });
      expect(r.ok).toBe(false);
      expect(r.text).toContain("names: Main, WorldEnvironment, Runner)");
      expect(r.text).not.toContain("(raw)");
    } finally {
      await raw.close();
    }
    const outside = await open("habits/h09_mesh");
    try {
      const r = await outside.job({ kind: "inspect", node: "Nope", at: 0.1 });
      expect(r.text).toMatch(/names: [^)]*Probe, Body\)/);
      expect(r.text).not.toContain("tree.scene");
      expect(r.text).not.toContain("Torus");
    } finally {
      await outside.close();
    }
  });

  it("the checkpoints' state hashes cost a small part of the ticks they cover (chest-run)", async () => {
    const g = await open("../../examples/chest-run");
    try {
      const page = await g.page("headless");
      /** Wall time of a call into the page (the page's own clock is game time). */
      const wall = async (fn: () => Promise<unknown>) => {
        const t = performance.now();
        await fn();
        return performance.now() - t;
      };
      await page.evaluate(() => window.draum!.start({}));
      const hashes: number[] = [];
      const ticks: number[] = [];
      for (let i = 0; i < 5; i++) {
        // 14 s is 840 ticks and 14 checkpoints; 140 hashes are ten times those
        hashes.push(await wall(() => page.evaluate(() => void Array.from({ length: 140 }, () => window.draum!.stateHash()))));
        await page.evaluate(() => window.draum!.start({}));
        ticks.push(await wall(() => page.evaluate(() => window.draum!.advance(14))));
      }
      await page.close();
      const median = (x: number[]) => [...x].sort((a, b) => a - b)[2];
      const share = median(hashes) / 10 / median(ticks);
      console.log(`chest-run: 14 checkpoints are ${(share * 100).toFixed(1)}% of 840 ticks`);
      expect(share).toBeLessThan(0.1);
    } finally {
      await g.close();
    }
  });

  it("a dev page held at boot replays a recording to the hash timeline run --replay has", async () => {
    const g = await open("../../examples/chest-run");
    try {
      const made = g.trace(await g.job({ kind: "run", seconds: 3, input: { hold: [{ action: "right", from: 0.3, to: 2.2 }], press: [{ action: "jump", at: 1 }] } }));
      const rec = made.recording as Recording;
      expect(rec.hashes!.length).toBe(4);
      const r = await g.job({ kind: "run", replay: g.file(rec) });
      expect(r.text).toContain("replay: matches the recording (4 checkpoints, last at tick 180)");
      const replayed = g.trace(r).recording as Recording;
      expect(replayed.hashes).toEqual(rec.hashes);
      // replayed alone, then with the handover to the devices
      const held = await g.page("dev-held");
      await pageReplay(held, rec, false);
      expect(await held.evaluate(() => window.draum!.timeline())).toEqual(rec.hashes);
      await held.close();
      // the game plays on after the handover: its checkpoints up to the recording's end are the recording's
      const live = await g.page("dev-held");
      await pageReplay(live, rec, true);
      const checkpoints = rec.hashes!.slice(0, -1);
      expect((await live.evaluate(() => window.draum!.timeline())).slice(0, checkpoints.length)).toEqual(checkpoints);
      await live.close();
    } finally {
      await g.close();
    }
  });
});
