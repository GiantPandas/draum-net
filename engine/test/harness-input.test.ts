import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { describe, expect, it } from "vitest";
import type { Recording } from "../src/engine/page.ts";
import { runJob, type Job, type JobResult } from "../src/node/jobs.ts";
import { PKG_ROOT } from "../src/node/paths.ts";
import { glArgs } from "../src/node/renderer.ts";
import { startServer, type Running } from "../src/node/server.ts";

/**
 * Device events as recorded input: a game that listens to the DOM itself gets a person's keys, pointer and wheel live,
 * and the same events at the same ticks from scripted input, playtests and replays. Also live load delivery, where a
 * load still on its way holds back none after it.
 */

const FIXTURES = path.join(PKG_ROOT, "test", "fixtures");
type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;

interface NodeState {
  path: string;
  position: number[];
  fields?: Record<string, unknown>;
}
interface Summary {
  ticks: number;
  prints: { t: number; text: string }[];
  scenes: { t: number; text: string }[];
  errors: unknown[];
  warnings: { t: number; text: string }[];
  nodes: NodeState[];
}

/** A copy of a fixture game (a folder under test/fixtures) with a server on it. */
async function open(fixture: string) {
  const root = mkdtempSync(path.join(tmpdir(), "draum-input-"));
  cpSync(path.join(FIXTURES, fixture), root, { recursive: true });
  const server: Running = await startServer({ root });
  const job = (j: JobInput): Promise<JobResult> => runJob({ renderer: server.renderer, root }, { cwd: root, ...j } as Job);
  const summary = (r: JobResult): Summary & { recording: Recording } => {
    const file = r.files!.find((f) => f.endsWith(".json"))!;
    const trace = JSON.parse(readFileSync(path.join(root, file), "utf8"));
    return { ...trace.summary, recording: trace.recording };
  };
  /** Runs a recording headless, from a file, as `draum run --replay` does. */
  const replay = async (rec: Recording) => {
    const file = path.join(root, `replay-${Date.now()}.json`);
    writeFileSync(file, JSON.stringify(rec));
    return summary(await job({ kind: "run", replay: file }));
  };
  return { root, server, job, summary, replay, close: () => server.close() };
}

const node = (s: { nodes: NodeState[] }, p: string) => s.nodes.find((n) => n.path === p)!;

/** A dev page of the game at the view size (the stage at scale 1), once it has ticked a little. */
async function devPage(browser: Awaited<ReturnType<typeof chromium.launch>>, url: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  await page.goto(`${url}/play.html?mode=dev`);
  await page.waitForFunction(() => (window.draum?.status().tick ?? 0) > 10, null, { timeout: 30_000 });
  return page;
}

describe("device events", () => {
  it("h04: run 1 --hold right moves the box its keydown listener drives, and its playtest passes", async () => {
    const g = await open("habits/h04_keydown");
    try {
      const s = g.summary(await g.job({ kind: "run", seconds: 1, input: { hold: [{ action: "right", from: 0 }] } }));
      expect(node(s, "World/Probe").position[0]).toBeGreaterThan(1);
      // the key behind the action is in the recording, so a replay does not add it again
      expect(s.recording.input).toEqual([
        [0, "key:KeyD", 1],
        [0, "right", 1],
      ]);
      expect(node(await g.replay(s.recording), "World/Probe")).toEqual(node(s, "World/Probe"));
      // an action held at half strength: its key is recorded, and the replay keeps the strength the run had
      const half = g.summary(await g.job({ kind: "run", seconds: 1, scene: "scenes/main.scene.js", input: { hold: [{ action: "forward", from: 0, strength: 0.5 }] } }));
      expect(half.recording.input).toEqual([
        [0, "key:KeyW", 1],
        [0, "forward", 0.5],
      ]);
      expect(node(half, "Main/Player").position).toEqual([0, 0.82, -3]);
      const replayed = await g.replay(half.recording);
      expect(replayed.nodes).toEqual(half.nodes);
      expect((replayed as unknown as { held: unknown }).held).toEqual({ forward: 0.5 });
      const t = await g.job({ kind: "playtest" });
      expect(t.ok).toBe(true);
      expect(t.text).toMatch(/\n1 passed$/);
    } finally {
      await g.close();
    }
  });

  it("input_raw playtests: t.click hits the cube, t.pointer turns a mouse look under pointer lock, t.key, t.wheel, HUD and data-action clicks", async () => {
    const g = await open("input_raw/game");
    try {
      const t = await g.job({ kind: "playtest" });
      expect(t.text).toContain("✓ a click on the cube hits it, and one beside it misses");
      expect(t.text).toContain("✓ a mouse move under pointer lock turns the camera");
      expect(t.text).toContain("✓ a click on a HUD button by its selector");
      expect(t.text).toContain("✓ a click on a data-action button taps its action, and one on the canvas presses the mouse:left action");
      expect(t.text).toContain("✓ a selector that matches nothing names the ids in the page");
      expect(t.text).toContain("✓ t.key presses a key the game listens for itself, and a bound key holds its action");
      expect(t.text).toMatch(/\n8 passed$/);
      expect(t.ok).toBe(true);
    } finally {
      await g.close();
    }
  });

  it("run --press key:KeyR@1 starts the level over at 1 s; --press click:#start@0.5 presses a HUD button", async () => {
    const g = await open("input_raw/game");
    try {
      const r = g.summary(await g.job({ kind: "run", seconds: 1.5, input: { press: [{ action: "key:KeyR", at: 1 }] } }));
      expect(r.scenes).toEqual([
        { t: 0, text: "scenes/main.scene.js" },
        { t: 1, text: "scenes/main.scene.js" },
      ]);
      expect(r.prints.map((p) => p.text)).toEqual(["ready at tick 0", "ready at tick 60"]);

      const c = g.summary(await g.job({ kind: "run", seconds: 1, input: { press: [{ action: "click:#start", at: 0.5 }] } }));
      expect(node(c, "World/Probe").fields).toMatchObject({ started: 1, clicks: 0 });
      expect(c.warnings).toEqual([]);
      // the click is in the recording as pointer entries at its tick
      expect(c.recording.input.filter(([, name]) => name.startsWith("pointer:"))).toEqual([
        [30, "pointer:x", 0.125],
        [30, "pointer:y", 0.1111],
        [30, "pointer:down", 0],
        [30, "pointer:up", 0],
        [30, "pointer:click", 0],
      ]);
      expect(node(await g.replay(c.recording), "World/Probe").fields).toMatchObject({ started: 1 });

      const p = g.summary(await g.job({ kind: "run", seconds: 1, input: { press: [{ action: "pointer:320,180", at: 0.5 }] } }));
      expect(node(p, "World/Probe").fields).toMatchObject({ hits: 1, clicks: 1, locked: true, fires: 1, details: "md1 c1 " });
      // the left button held the mouse:left action from the press to its release, as a person's does
      expect(p.recording.input.filter(([, name]) => name === "fire")).toEqual([
        [30, "fire", 1],
        [36, "fire", 0],
      ]);

      // a press of the mouse:left action clicks at its release, as a person's press does
      const f = g.summary(await g.job({ kind: "run", seconds: 1, input: { press: [{ action: "fire", at: 0.5 }] } }));
      expect(node(f, "World/Probe").fields).toMatchObject({ hits: 1, clicks: 1, fires: 1, details: "md1 c1 " });
      expect(f.recording.input.filter(([, name]) => name.startsWith("pointer:"))).toEqual([
        [30, "pointer:down", 0],
        [36, "pointer:up", 0],
        [36, "pointer:click", 0],
        // the game's click handler asks for the pointer lock
        [37, "pointer:lock", 1],
      ]);

      // a click on a data-action button taps its action, as a person's does: pressed and released in one tick, it
      // holds the action for that tick
      const d = g.summary(await g.job({ kind: "run", seconds: 1, input: { press: [{ action: 'click:[data-action="jump"]', at: 0.5 }] } }));
      expect(node(d, "World/Probe").fields).toMatchObject({ jumps: 1, fires: 0, keyLog: "" });
      expect(d.recording.input.filter(([, name]) => !name.startsWith("pointer:"))).toEqual([
        [30, "jump", 1],
        [31, "jump", 0],
      ]);
      expect(node(await g.replay(d.recording), "World/Probe").fields).toMatchObject({ jumps: 1, fires: 0 });
    } finally {
      await g.close();
    }
  });

  it("a click selector that matches nothing is a run warning; a code that is not a KeyboardEvent code is refused", async () => {
    const g = await open("input_raw/game");
    try {
      const s = g.summary(await g.job({ kind: "run", seconds: 1, input: { press: [{ action: "click:#start-button", at: 0.5 }] } }));
      expect(s.warnings.map((w) => w.text)).toEqual(['--press click:#start-button at 0.500 s: no element matches "#start-button" in the page (elements with ids: #start, #label)']);
      await expect(g.job({ kind: "run", seconds: 1, input: { press: [{ action: "key:Foo", at: 1 }] } })).rejects.toThrow(
        '--press key:Foo: "Foo" is not a KeyboardEvent code (for example KeyA, Digit1, Space, ArrowLeft, Enter, Escape, ShiftLeft)',
      );
      await expect(g.job({ kind: "run", seconds: 1, input: { hold: [{ action: "key:space", from: 0 }] } })).rejects.toThrow('--hold key:space: "space" is not a KeyboardEvent code');
      // plain actions are still checked against game.js
      await expect(g.job({ kind: "run", seconds: 1, input: { hold: [{ action: "fly", from: 0 }] } })).rejects.toThrow(/no action "fly" in game.js input \(actions: right, jump, fire\)/);
    } finally {
      await g.close();
    }
  });

  it("a session played with a real keyboard and mouse in a dev page replays headless to the same state; a tap within one tick reaches the listener twice, in order", async () => {
    const g = await open("input_raw/game");
    const browser = await chromium.launch({ args: glArgs() });
    try {
      const page = await devPage(browser, g.server.url);
      await page.mouse.move(200, 100);
      await page.mouse.move(320, 180, { steps: 4 });
      // on the cube
      await page.mouse.click(320, 180);
      await page.keyboard.down("KeyD");
      await page.waitForTimeout(300);
      await page.keyboard.up("KeyD");
      // taps of keys bound to nothing, each a keydown and a keyup with no tick between them (most of the time)
      const tapped = ["KeyQ", "KeyE", "KeyT", "KeyY", "KeyU", "KeyI"];
      for (const code of tapped) {
        await page.keyboard.down(code);
        await page.keyboard.up(code);
        await page.waitForTimeout(50);
      }
      await page.mouse.dblclick(500, 300);
      await page.mouse.wheel(0, 120);
      await page.click("#start");
      await page.waitForTimeout(300);
      const live = await page.evaluate(() => {
        const a = window.draum!;
        a.setHold(true);
        return { nodes: a.summary().nodes as unknown as NodeState[], rec: a.recording() };
      });
      const probe = node(live, "World/Probe").fields!;
      // the click counts of the mouse events: a click, then a double click
      expect(probe).toMatchObject({ hits: 1, misses: 2, clicks: 3, dblclicks: 1, wheel: 120, started: 1, details: "md1 c1 md1 c1 md2 c2 " });
      expect(probe.moves).toBeGreaterThan(4);
      expect(node(live, "World/Mover").position[0]).toBeGreaterThan(0.3);
      // the person's events are in the recording
      const names = new Set(live.rec.input.map(([, name]) => name));
      for (const name of ["key:KeyD", "key:KeyQ", "pointer:x", "pointer:dx", "pointer:move", "pointer:down", "pointer:up", "pointer:click", "pointer:dblclick", "wheel:y", "right"]) expect(names).toContain(name);
      // a tap whose keydown and keyup came between the same two ticks
      const log = String(probe.keyLog);
      const taps = tapped.filter((c) => new RegExp(`down ${c} \\w (\\d+); up ${c} \\1; `).test(log));
      expect(taps.length).toBeGreaterThan(0);

      const replayed = await g.replay(live.rec);
      expect(replayed.errors).toEqual([]);
      expect(replayed.nodes).toEqual(live.nodes);
    } finally {
      await browser.close();
      await g.close();
    }
  });

  it("a focus move inside the page releases no key; a key's click on a focused button and a data-action click replay", async () => {
    const g = await open("input_raw/game");
    const browser = await chromium.launch({ args: glArgs() });
    try {
      const page = await devPage(browser, g.server.url);
      // the button takes the focus, and Enter clicks it again (a click with no pointer behind it)
      await page.click("#start");
      await page.keyboard.press("Enter");
      await page.click('[data-action="jump"]');
      // a click on the canvas moves the focus off the button while D is held
      await page.keyboard.down("KeyD");
      await page.waitForTimeout(200);
      await page.mouse.click(400, 300);
      await page.waitForTimeout(200);
      await page.keyboard.up("KeyD");
      await page.waitForTimeout(300);
      const live = await page.evaluate(() => {
        const a = window.draum!;
        a.setHold(true);
        return { nodes: a.summary().nodes as unknown as NodeState[], rec: a.recording() };
      });
      const probe = node(live, "World/Probe").fields!;
      expect(probe).toMatchObject({ started: 2, jumps: 1, misses: 1 });
      // one keyup of D, the person's
      expect(String(probe.keyLog).match(/up KeyD/g)).toHaveLength(1);
      expect(live.rec.input.filter(([, name]) => name === "key:KeyD").map(([, , v]) => v)).toEqual([1, 0]);
      // the click Enter made has no pointer: its count is 0, and it is recorded at the middle of the button (where the
      // mouse clicked it before, so no new pointer:x or pointer:y)
      const enter = live.rec.input.findIndex(([, name, v]) => name === "key:Enter" && v === 1);
      expect(live.rec.input.slice(enter + 1, enter + 3).map(([, name, v]) => [name, v])).toEqual([
        ["pointer:detail", 0],
        ["pointer:click", 0],
      ]);

      const replayed = await g.replay(live.rec);
      expect(replayed.errors).toEqual([]);
      expect(replayed.nodes).toEqual(live.nodes);
    } finally {
      await browser.close();
      await g.close();
    }
  });

  it("a keydown that game code dispatches presses no action", async () => {
    const g = await open("input_raw/game");
    const browser = await chromium.launch({ args: glArgs() });
    try {
      const page = await devPage(browser, g.server.url);
      const after = await page.evaluate(async () => {
        const a = window.draum!;
        await a.engine.start({ scene: "scenes/synthetic.scene.js" });
        const t = a.engine.tree!;
        while (t.tick < 30) await new Promise((r) => requestAnimationFrame(r));
        return { sent: (t.find("Faker") as unknown as { sent: boolean }).sent, x: t.find("Mover")!.position.x, held: t.input.held(), input: t.input.recording };
      });
      expect(after).toEqual({ sent: true, x: 0, held: {}, input: [] });
    } finally {
      await browser.close();
      await g.close();
    }
  });

  it("a dev page session replays to the same state: a drag the canvas captured, clicks across elements, a label, keypress, auxclick, hover and a pinch", async () => {
    const g = await open("input_raw/dom");
    const browser = await chromium.launch({ args: glArgs() });
    try {
      const page = await devPage(browser, g.server.url);
      // a drag on the canvas, released over the HUD panel: the canvas has the pointer captured, so it gets the moves
      // over the panel, the release and the click
      await page.mouse.move(100, 180);
      await page.mouse.down();
      for (const x of [200, 300, 450, 550]) await page.mouse.move(x, 180);
      await page.mouse.up();
      // moves with no button over the canvas: no drag
      for (const x of [300, 200]) await page.mouse.move(x, 180);
      // a press on the Buy button released on the canvas: the click goes to the stage, which holds both
      await page.mouse.move(470, 40);
      await page.mouse.down();
      await page.mouse.move(300, 200);
      await page.mouse.up();
      // KeyK has a character and no action; KeyD is bound to one, and the engine cancels its keydown
      await page.keyboard.press("KeyK");
      await page.keyboard.press("KeyD");
      // the label forwards its click to the checkbox
      const label = (await page.locator(".sound").boundingBox())!;
      await page.mouse.click(label.x + label.width - 10, label.y + label.height / 2);
      await page.mouse.click(100, 300, { button: "middle" });
      // a trackpad pinch: a wheel event with ctrlKey and no Control key
      const cdp = await page.context().newCDPSession(page);
      await page.mouse.move(200, 200);
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 200, y: 200, deltaX: 0, deltaY: 4, modifiers: 2 });
      await page.waitForTimeout(300);
      const live = await page.evaluate(() => {
        const a = window.draum!;
        a.setHold(true);
        return { nodes: a.summary().nodes as unknown as NodeState[], rec: a.recording() };
      });
      const dom = node(live, "World/Dom").fields!;
      expect(dom).toMatchObject({ yaw: 450, dragging: false, canvasClicks: 1, buys: 0, clickTargets: "CANVAS stage sound chk ", checked: true, keys: "k", auxclicks: 1, hovers: 1, pinches: 1, zoom: 40 });
      expect(dom.overs).toBeGreaterThan(1);
      // one click entry for the label's click: the replayed label forwards it again
      expect(live.rec.input.filter(([, name]) => name === "pointer:click")).toHaveLength(3);
      expect(live.rec.input).toContainEqual([expect.any(Number), "pointer:mods", 2]);

      const replayed = await g.replay(live.rec);
      expect(replayed.errors).toEqual([]);
      expect(replayed.nodes).toEqual(live.nodes);
    } finally {
      await browser.close();
      await g.close();
    }
  });

  it("a click in the margin beside the stage of a wider dev page reaches the body, in the replay too", async () => {
    const g = await open("input_raw/dom");
    const browser = await chromium.launch({ args: glArgs() });
    try {
      // the stage keeps its size, 180 px in from the left
      const page = await browser.newPage({ viewport: { width: 1000, height: 360 } });
      await page.goto(`${g.server.url}/play.html?mode=dev`);
      await page.waitForFunction(() => (window.draum?.status().tick ?? 0) > 10, null, { timeout: 30_000 });
      await page.mouse.click(60, 180);
      await page.waitForTimeout(200);
      const live = await page.evaluate(() => {
        const a = window.draum!;
        a.setHold(true);
        return { nodes: a.summary().nodes as unknown as NodeState[], rec: a.recording() };
      });
      expect(node(live, "World/Dom").fields).toMatchObject({ clickTargets: "BODY ", canvasClicks: 0, captures: 0 });
      expect(live.rec.input).toContainEqual([expect.any(Number), "pointer:x", -0.1875]);
      const replayed = await g.replay(live.rec);
      expect(replayed.nodes).toEqual(live.nodes);
    } finally {
      await browser.close();
      await g.close();
    }
  });

  it("see with several times ticks at the view size: a pointer press aims as in run; a hidden element is not clicked", async () => {
    const g = await open("input_raw/dom");
    try {
      const aim = (text: string) => text.match(/#aim "([^"]+)"/)?.[1];
      const run = await g.job({ kind: "run", seconds: 1.5, input: { press: [{ action: "pointer:301,300", at: 1 }] } });
      const see = await g.job({ kind: "see", at: [0.5, 1.5], input: { press: [{ action: "pointer:301,300", at: 1 }] } });
      expect(aim(run.text)).toBe("-0.059375");
      expect(aim(see.text)).toBe("-0.059375");

      const s = g.summary(await g.job({ kind: "run", seconds: 1, input: { press: [{ action: "click:.again", at: 0.5 }] } }));
      expect(s.warnings.map((w) => w.text)).toEqual(['--press click:.again at 0.500 s: ".again" matches an element that is not shown (0×0)']);
      expect(node(s, "World/Dom").fields).toMatchObject({ canvasClicks: 0, clickTargets: "" });
      expect(s.recording.input.filter(([, name]) => name.startsWith("pointer:"))).toEqual([]);

      const t = await g.job({ kind: "playtest" });
      expect(t.text).toMatch(/\n3 passed$/);
      expect(t.ok).toBe(true);
    } finally {
      await g.close();
    }
  });

  it("a key pressed while the start's level loads, and one while a load's code runs, replay between the same loads", async () => {
    const g = await open("input_raw/order");
    const browser = await chromium.launch({ args: glArgs() });
    try {
      const page = await browser.newPage({ viewport: { width: 320, height: 200 } });
      // the level ready() asks for is held until KeyK is down: the key comes during the start
      await page.route("**/data/level.json", async (route) => {
        await page.keyboard.press("KeyK");
        await new Promise((r) => setTimeout(r, 300));
        await route.continue();
      });
      // KeyJ goes down while the code after the late load builds: it comes after that load
      let pressed: Promise<void> | null = null;
      page.on("console", (m) => {
        if (m.text().includes("building the late level")) pressed ??= page.keyboard.press("KeyJ");
      });
      await page.goto(`${g.server.url}/play.html?mode=dev`);
      await page.waitForFunction(() => ((window.draum?.engine.tree?.find("Order") as unknown as { lateAt: number } | null)?.lateAt ?? -1) > 0, null, { timeout: 30_000 });
      await pressed;
      await page.waitForTimeout(200);
      const live = await page.evaluate(() => {
        const a = window.draum!;
        a.setHold(true);
        return { nodes: a.summary().nodes as unknown as NodeState[], rec: a.recording() };
      });
      const order = node(live, "World/Order").fields!;
      const lateAt = order.lateAt as number;
      expect(order.log).toBe(`KeyK@0:out KeyJ@${lateAt}:in+late `);
      // the start's delivery after the key; the late load's before KeyJ
      expect(live.rec.input.slice(0, 3)).toEqual([
        [0, "key:KeyK", 1],
        [0, "key:KeyK", 0],
        [0, "io:start", 1],
      ]);
      const late = live.rec.input.findIndex(([t, name]) => t === lateAt && name === "io");
      expect(live.rec.input[late + 1]).toEqual([lateAt, "key:KeyJ", 1]);

      const replayed = await g.replay(live.rec);
      expect(replayed.errors).toEqual([]);
      expect(replayed.nodes).toEqual(live.nodes);
      // the replay goes by the order in the recording: KeyJ first, then the late load
      const swapped = [...live.rec.input];
      [swapped[late], swapped[late + 1]] = [swapped[late + 1], swapped[late]];
      expect(node(await g.replay({ ...live.rec, input: swapped }), "World/Order").fields!.log).toBe(`KeyK@0:out KeyJ@${lateAt}:in `);
    } finally {
      await browser.close();
      await g.close();
    }
  });

  it("a recording of format 1 with actions only replays to the summary it had before device events", async () => {
    const g = await open("habits/h04_keydown");
    try {
      // as master d27a1ca replays it
      const old: Recording = {
        format: 1,
        game: "Starter",
        scene: "scenes/main.scene.js",
        seed: 1,
        tickRate: 60,
        ticks: 150,
        input: [
          [0, "right", 1],
          [30, "jump", 1],
          [36, "jump", 0],
          [70, "forward", 1],
          [90, "right", 0],
          [120, "forward", 0],
        ],
      };
      const s = (await g.replay(old)) as unknown as Record<string, unknown>;
      expect({ ticks: s.ticks, nodes: s.nodes, signals: s.signals, prints: s.prints, errors: s.errors, warnings: s.warnings, ui: s.ui, held: s.held, sounds: s.sounds }).toEqual({
        ticks: 150,
        nodes: [
          { path: "Main/Player", type: "CharacterBody3D", script: "Player", position: [8.414, 0.82, -4.414], velocity: [0, 0, 0], onFloor: true, fields: { speed: 6, jumpSpeed: 7.5, coins: 1 } },
          { path: "Main/Coin2", type: "Area3D", script: "Coin", position: [-3, 1, -2] },
          { path: "Main/Coin3", type: "Area3D", script: "Coin", position: [4, 2, -3] },
          { path: "Main/Camera", type: "Camera3D", script: "FollowCamera", position: [8.412, 6.882, 5.632], fields: { target: "Player", offset: [0, 6, 10], smoothing: 6 } },
        ],
        signals: [{ signal: "Coin1.bodyEntered", count: 1, first: 0.36666666666666664, last: 0.36666666666666664 }],
        prints: [],
        errors: [],
        warnings: [],
        ui: { "#coins": "1" },
        held: {},
        sounds: { coin: 1, jump: 1 },
      });
    } finally {
      await g.close();
    }
  });
});

describe("live loads", () => {
  type Hol = { levelAt: number; reportAt: number };

  it("a slow POST holds back no later load: the level data lands a tick or two after it is in, and the replay delivers the same", async () => {
    const g = await open("input_raw/hol");
    const browser = await chromium.launch({ args: glArgs() });
    try {
      const page = await browser.newPage({ viewport: { width: 320, height: 200 } });
      // the score report hangs for 6 s
      await page.route("**/slow/report", async (route) => {
        await new Promise((r) => setTimeout(r, 6000));
        await route.fulfill({ status: 204 }).catch(() => {});
      });
      await page.goto(`${g.server.url}/play.html?mode=dev`);
      await page.waitForFunction(() => (window.draum?.status().tick ?? 0) > 120, null, { timeout: 30_000 });
      const live = await page.evaluate(() => {
        const a = window.draum!;
        a.setHold(true);
        const h = a.engine.tree!.find("Hol") as unknown as Hol;
        return { at: { levelAt: h.levelAt, reportAt: h.reportAt }, nodes: a.summary().nodes as unknown as NodeState[], rec: a.recording() };
      });
      // asked for at tick 60; the report is still on its way
      expect(live.at.reportAt).toBe(-1);
      expect(live.at.levelAt).toBeGreaterThanOrEqual(61);
      expect(live.at.levelAt).toBeLessThanOrEqual(70);
      // the POST is load 0, the level data load 1: delivered out of issue order
      expect(live.rec.input).toEqual([[live.at.levelAt, "io:1", 1]]);

      const replayed = await g.replay(live.rec);
      expect(node(replayed, "World/Hol").fields).toEqual({ levelAt: live.at.levelAt, reportAt: -1 });
      expect(replayed.nodes).toEqual(live.nodes);
      // a replay re-records the same deliveries
      expect(replayed.recording.input).toEqual(live.rec.input);
    } finally {
      await browser.close();
      await g.close();
    }
  });

  it("counted deliveries replay as before, and the deliveries of a tick go in the order of the recording", async () => {
    const g = await open("input_raw/hol");
    try {
      const rec = (input: Recording["input"]): Recording => ({ format: 1, game: "HeadOfLine", scene: "scenes/main.scene.js", seed: 1, tickRate: 60, ticks: 120, input, harness: 1, io: true });
      const fields = async (input: Recording["input"]) => node(await g.replay(rec(input)), "World/Hol").fields;
      // headless the POST gets the server's 404 at once; the recordings say when the game gets each load
      expect(await fields([[64, "io", 1]])).toEqual({ levelAt: -1, reportAt: 64 });
      expect(await fields([[64, "io", 2]])).toEqual({ levelAt: 64, reportAt: 64 });
      expect(await fields([[64, "io:1", 1], [70, "io", 1]])).toEqual({ levelAt: 64, reportAt: 70 });
      expect(await fields([[64, "io:1", 1], [64, "io", 1]])).toEqual({ levelAt: 64, reportAt: 64 });
      expect(await fields([[64, "io", 1], [64, "io:1", 1]])).toEqual({ levelAt: 64, reportAt: 64 });
      // a plain run delivers both before the next tick, in issue order
      expect(node(g.summary(await g.job({ kind: "run", seconds: 2 })), "World/Hol").fields).toEqual({ levelAt: 61, reportAt: 31 });
    } finally {
      await g.close();
    }
  });
});
