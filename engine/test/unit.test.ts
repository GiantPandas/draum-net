import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { currentOwner } from "../src/engine/harness/context.ts";
import { AWAITS, Scheduler } from "../src/engine/harness/scheduler.ts";
import { ScriptedInput } from "../src/engine/input.ts";
import type { Node3D } from "../src/engine/node.ts";
import { Random } from "../src/engine/random.ts";
import { Trace } from "../src/engine/trace.ts";
import type { SceneTree } from "../src/engine/tree.ts";
import { checkGame, literal, parseFile } from "../src/node/check.ts";
import { formatNotes, parseNotes, readNotes, updateNote, writeNotes, type Note } from "../src/node/files.ts";
import { allowedImport } from "../src/shared/importmap.ts";
import * as acorn from "acorn";

function game(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "draum-unit-"));
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), text);
  }
  return dir;
}

const HEADER = "export const game = { format: 1, name: 'T', main: 'scenes/main.scene.js' };\n";

describe("Random", () => {
  it("gives the same numbers for the same seed and others for another", () => {
    const a = new Random(42);
    const b = new Random(42);
    const c = new Random(43);
    const xs = Array.from({ length: 5 }, () => a.randf());
    expect(Array.from({ length: 5 }, () => b.randf())).toEqual(xs);
    expect(c.randf()).not.toBe(xs[0]);
    for (const x of xs) expect(x >= 0 && x < 1).toBe(true);
  });

  it("keeps ranges", () => {
    const r = new Random(1);
    for (let i = 0; i < 1000; i++) {
      const n = r.randiRange(-3, 3);
      expect(Number.isInteger(n) && n >= -3 && n <= 3).toBe(true);
      const f = r.randfRange(2, 5);
      expect(f >= 2 && f < 5).toBe(true);
    }
  });
});

describe("Scheduler", () => {
  it("fire(tree) and frame(tree) hold pausable timers and frames while the tick is paused", () => {
    const tree = { tick: 5, activeTick: 5, dt: 1 / 60, time: 5 / 60, _tickPaused: false, _settle: () => undefined } as unknown as SceneTree;
    const s = new Scheduler(tree);
    const fired: string[] = [];
    s.add("timeout", () => fired.push("timeout"), 0, [], { owner: null });
    s.add("raf", () => fired.push("raf"), 0, [], { owner: null });
    Object.assign(tree, { tick: 6, activeTick: 6, _tickPaused: true });
    s.fire(tree);
    s.frame(tree);
    expect(fired).toEqual([]);
    Object.assign(tree, { _tickPaused: false });
    s.fire(tree);
    s.frame(tree);
    expect(fired).toEqual(["timeout", "raf"]);
  });

  /** A tree at tick 0 and nodes in it (or out of it) as the scheduler sees them. */
  function setup() {
    const tree = { tick: 0, activeTick: 0, dt: 1 / 60, time: 0, _tickPaused: false, _error: (e: unknown) => { throw e; }, _settle: () => undefined } as unknown as SceneTree;
    const s = new Scheduler(tree);
    const node = (name: string, inTree = true) => ({ name, tree: inTree ? tree : null, parent: null, _autoload: false, _leftAt: inTree ? null : 0 }) as unknown as Node3D;
    /** The timer and frame phases of the next tick. */
    const next = () => {
      Object.assign(tree, { tick: tree.tick + 1, activeTick: tree.activeTick + 1 });
      s.fire(tree);
      s.frame(tree);
      return s.endChains();
    };
    return { tree, s, node, next };
  }
  const who = () => (currentOwner() as { name?: string } | null)?.name ?? "none";

  it("the code after an await of a callback keeps the callback's owner for AWAITS more awaits, then the owner is null", async () => {
    const { s, node, next } = setup();
    const seen: string[] = [];
    const sleep = (owner: Node3D | null) => new Promise((r) => s.add("timeout", r, 0, [], { owner }));
    const loop = async (owner: Node3D, awaits: number) => {
      await sleep(owner);
      seen.push(`${owner.name}: ${who()}`);
      for (let i = 0; i < awaits; i++) await null;
      seen.push(`${owner.name} after ${awaits} more: ${who()}`);
    };
    void loop(node("A"), 2);
    void loop(node("B"), AWAITS);
    void loop(node("C"), AWAITS + 1);
    void sleep(null).then(() => seen.push(`no owner: ${who()}`));
    const chains = next();
    expect(chains).not.toBeNull();
    await chains;
    for (let i = 0; i < 3; i++) await null;
    expect(seen).toEqual([
      "A: A",
      "B: B",
      "C: C",
      "no owner: none",
      "A after 2 more: A",
      `B after ${AWAITS} more: B`,
      `C after ${AWAITS + 1} more: none`,
    ]);
    expect(currentOwner()).toBeNull();
    // a tick whose callbacks have no owner queues no chains
    s.add("timeout", () => {}, 0, [], { owner: null });
    expect(next()).toBeNull();
  });

  it("a node's interval, frame and this.after do not run once it is out of the tree; its one-shot does", () => {
    const { s, node, next } = setup();
    const ran: string[] = [];
    const gone = node("Gone", false);
    for (const kind of ["interval", "raf", "nodeAfter", "timeout"] as const) s.add(kind, () => ran.push(kind), 0, [], { owner: gone, scope: kind === "timeout" ? undefined : "node" });
    void next();
    expect(ran).toEqual(["timeout"]);
    expect(s.counts()).toEqual({ timeout: 0, interval: 0, raf: 0, after: 0 });
  });

  it("a frame cancelled by an earlier frame of the same phase does not run", () => {
    const { s, node, next } = setup();
    const ran: string[] = [];
    const a = node("A");
    let second = 0;
    s.add("raf", () => (ran.push("first"), s.cancel(second)), 0, [], { owner: a });
    second = s.add("raf", () => ran.push("second"), 0, [], { owner: a });
    void next();
    expect(ran).toEqual(["first"]);
  });

  it("a function set again reuses the stack of where it was first set", () => {
    const { s } = setup();
    const loop = () => {};
    const entries = (s as unknown as { entries: Map<number, { at: Error }> }).entries;
    const [a, b, c] = [s.add("raf", loop, 0, [], { owner: null }), s.add("raf", loop, 0, [], { owner: null }), s.add("raf", () => {}, 0, [], { owner: null })];
    expect(entries.get(b)!.at).toBe(entries.get(a)!.at);
    expect(entries.get(c)!.at).not.toBe(entries.get(a)!.at);
  });
});

describe("ScriptedInput", () => {
  const map = { right: ["KeyD", "ArrowRight"], jump: ["Space"], fire: ["mouse:left"], forward: ["KeyW"] };

  it("keeps device entries apart by tick and skips load deliveries; its actions come from the action entries", () => {
    const s = new ScriptedInput([
      [0, "key:KeyD", 1],
      [0, "pointer:x", 0.5],
      [0, "io", 2],
      [3, "io:4", 1],
      [2, "jump", 1],
      [4, "key:KeyD", 0],
      [5, "jump", 0],
    ]);
    expect(s.devices(0)).toEqual([
      [0, "key:KeyD", 1],
      [0, "pointer:x", 0.5],
    ]);
    expect(s.devices(3)).toEqual([]);
    // a key entry holds no action by itself: the tick boundary reports the keys its events press (a replay's do not)
    const at = (tick: number) => Object.fromEntries(s.read(tick, map));
    expect(at(0)).toEqual({});
    expect(at(2)).toEqual({ jump: 1 });
    expect(at(5)).toEqual({});
  });

  it("a recording's action strength stands beside the key recorded with it", () => {
    const s = new ScriptedInput([
      [0, "key:KeyW", 1],
      [0, "forward", 0.5],
    ]);
    expect(Object.fromEntries(s.read(0, map))).toEqual({ forward: 0.5 });
    expect(Object.fromEntries(s.read(1, map))).toEqual({ forward: 0.5 });
  });

  it("keys and buttons pressed hold their actions by max; a press and release within a tick holds them for that tick", () => {
    const s = new ScriptedInput([[0, "forward", 0.5]]);
    s.press("KeyW", true);
    s.press("mouse:left", true);
    expect(Object.fromEntries(s.read(0, map))).toEqual({ forward: 1, fire: 1 });
    expect(s.heldByDevices("forward")).toBe(true);
    s.press("KeyW", false);
    s.press("mouse:left", false);
    s.press("Space", true);
    s.press("Space", false);
    expect(Object.fromEntries(s.read(1, map))).toEqual({ forward: 0.5, jump: 1 });
    // released in this tick: the change came with the key's own events
    expect(s.heldByDevices("fire")).toBe(true);
    expect(Object.fromEntries(s.read(2, map))).toEqual({ forward: 0.5 });
    expect(s.heldByDevices("fire")).toBe(false);
  });

  it("a tap holds its action until the tick whose entries leave no mouse button down, and for one tick at least, as a data-action press does live", () => {
    // the entries' buttons, and the taps and presses the tick boundary makes of them as it dispatches them
    const s = new ScriptedInput([
      [0, "pointer:down", 0],
      [0, "pointer:down", 1],
      [2, "pointer:up", 1],
      [2, "pointer:down", 2],
      [2, "pointer:up", 2],
      [3, "pointer:up", 0],
      [4, "pointer:down", 0],
      [4, "pointer:up", 0],
      [6, "pointer:down", 3],
      [7, "pointer:up", 3],
      [8, "click:#jump", 0],
    ]);
    // the left button on one data-action element, the middle one on another whose action game.js lacks
    s.tap("jump");
    s.tap("unbound");
    expect(Object.fromEntries(s.read(0, map))).toEqual({ jump: 1 });
    expect(Object.fromEntries(s.read(1, map))).toEqual({ jump: 1 });
    // the middle one up, the right one pressed and released on the way
    s.press("mouse:middle", false);
    s.press("mouse:right", true);
    s.press("mouse:right", false);
    expect(Object.fromEntries(s.read(2, map))).toEqual({ jump: 1 });
    s.press("mouse:left", false);
    expect(Object.fromEntries(s.read(3, map))).toEqual({});
    // pressed and released within one tick: held for that tick
    s.tap("jump");
    s.press("mouse:left", false);
    expect(Object.fromEntries(s.read(4, map))).toEqual({ jump: 1 });
    expect(Object.fromEntries(s.read(5, map))).toEqual({});
    // the back button binds no action, so its release presses nothing: its entry ends the hold
    s.tap("jump");
    expect(Object.fromEntries(s.read(6, map))).toEqual({ jump: 1 });
    expect(Object.fromEntries(s.read(7, map))).toEqual({});
    // a click: entry presses and releases the left button within its tick
    s.tap("jump");
    s.press("mouse:left", false);
    expect(Object.fromEntries(s.read(8, map))).toEqual({ jump: 1 });
    expect(Object.fromEntries(s.read(9, map))).toEqual({});
  });

  it("computes a tick once", () => {
    const s = new ScriptedInput([[1, "jump", 1]]);
    let drives = 0;
    s.drive = () => {
      drives++;
    };
    expect(s.peek(1, map).get("jump")).toBe(1);
    expect(s.read(1, map).get("jump")).toBe(1);
    expect(drives).toBe(1);
  });
});

describe("Trace", () => {
  it("keeps one warning per rule and site, and per text when a rule warning has no site", () => {
    const t = new Trace();
    const warn = (text: string, rule?: string, at?: string) => t.warn({ tick: 0, t: 0, kind: "warn", text, rule, at });
    expect(warn("A.process is async", "async-hook")).toBe(true);
    expect(warn("B.physicsProcess is async", "async-hook")).toBe(true);
    expect(warn("A.process is async", "async-hook")).toBe(false);
    expect(warn("got 404 at scripts/a.js:1:1", "load-404", "scripts/a.js:1:1")).toBe(true);
    expect(warn("got 404 at scripts/a.js:1:1, again", "load-404", "scripts/a.js:1:1")).toBe(false);
    expect(warn("a plain warning")).toBe(true);
    expect(warn("a plain warning")).toBe(false);
    expect(t.events.map((e) => e.text)).toEqual(["A.process is async", "B.physicsProcess is async", "got 404 at scripts/a.js:1:1", "a plain warning"]);
  });
});

describe("the static check", () => {
  it("reads the header literal and passes a good game", () => {
    const dir = game({ "game.js": HEADER, "scenes/main.scene.js": "import { node, Node3D } from 'draum';\nexport default node(Node3D);\n" });
    const r = checkGame(dir);
    expect(r.problems).toEqual([]);
    expect(r.header).toMatchObject({ name: "T", main: "scenes/main.scene.js" });
  });

  it("gives the file and line of a syntax error", () => {
    const dir = game({ "game.js": HEADER, "scripts/p.js": "export class P {\n  ready() {\n    if (x {\n  }\n}\n" });
    const p = checkGame(dir).problems;
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ level: "error", file: "scripts/p.js", line: 3 });
  });

  it("catches missing files, files outside the game, and libraries the page does not have", () => {
    const dir = game({
      "game.js": HEADER,
      "scenes/main.scene.js": "import { x } from '../scripts/missing.js';\nimport y from '../../outside.js';\nimport _ from 'lodash';\nexport default 1;\n",
    });
    const msgs = checkGame(dir).problems.map((p) => p.message);
    expect(msgs.some((m) => m.includes("no such file"))).toBe(true);
    expect(msgs.some((m) => m.includes("leaves the game folder"))).toBe(true);
    expect(msgs.some((m) => m.includes('import "lodash"'))).toBe(true);
  });

  it("wants game.js, a literal header and a default export in scenes", () => {
    expect(checkGame(game({ "x.js": "" })).problems[0].message).toContain("no game.js");
    const dir = game({ "game.js": "const n = 'T';\nexport const game = { format: 1, name: n };\n", "scenes/a.scene.js": "export const x = 1;\n" });
    const msgs = checkGame(dir).problems.map((p) => p.message);
    expect(msgs.some((m) => m.includes("plain literal"))).toBe(true);
    expect(msgs.some((m) => m.includes("export default node"))).toBe(true);
  });

  it("evaluates plain literals only", () => {
    const expr = (src: string) => (acorn.parseExpressionAt(src, 0, { ecmaVersion: "latest" }) as unknown) as Parameters<typeof literal>[0];
    expect(literal(expr("{ a: 1, b: [-2, 'x', true, null], c: `t` }"))).toEqual({ a: 1, b: [-2, "x", true, null], c: "t" });
    expect(literal(expr("{ a: f() }"))).toBeUndefined();
    expect(parseFile("import('./a.js')").info!.imports[0].spec).toBe("./a.js");
  });

  it("knows the import map's names", () => {
    expect(allowedImport("three")).toBe(true);
    expect(allowedImport("three/addons/controls/OrbitControls.js")).toBe(true);
    expect(allowedImport("draum/test")).toBe(true);
    expect(allowedImport("skap/runtime")).toBe(true);
    expect(allowedImport("react")).toBe(false);
  });
});

describe("notes", () => {
  it("round-trip through game.feedback.md", () => {
    const notes: Note[] = [
      { id: 1, status: "open", node: "Main/Step", time: "2026-12-05 20:57", at: { t: 3.8, tick: 228 }, point: [4.3, 1, -1.58], screenshot: ".draum/feedback/note-1.png", recording: ".draum/feedback/note-1.json", text: "Too low.\nMake it taller." },
      { id: 2, status: "done", node: "game", time: "2026-12-05 21:00", text: "More coins", reply: "added three" },
    ];
    expect(parseNotes(formatNotes(notes))).toEqual(notes);
  });

  it("updateNote patches text and preserves other fields", () => {
    const root = mkdtempSync(path.join(tmpdir(), "draum-note-"));
    try {
      const notes: Note[] = [
        { id: 1, status: "open", node: "Main/Step", time: "2026-12-05 20:57", at: { t: 3.8, tick: 228 }, text: "Too low.\nMake it taller." },
      ];
      writeNotes(root, notes);
      const updated = updateNote(root, 1, { text: "Even lower.\nMake it much taller." });
      expect(updated.text).toBe("Even lower.\nMake it much taller.");
      expect(updated.status).toBe("open");
      expect(updated.node).toBe("Main/Step");
      const reread = readNotes(root);
      expect(reread[0].text).toBe("Even lower.\nMake it much taller.");
    } finally {
      rmSync(root, { recursive: true });
    }
  });

  it("updateNote ignores undefined patch fields instead of clearing them", () => {
    const root = mkdtempSync(path.join(tmpdir(), "draum-note-"));
    try {
      writeNotes(root, [{ id: 1, status: "open", node: "game", time: "2026-12-13 12:00", text: "old text", reply: "kept" }]);
      // a text-only edit from the dev page sends status and reply as undefined; they must not wipe the note
      const edited = updateNote(root, 1, { status: undefined, reply: undefined, text: "new text" });
      expect(edited.text).toBe("new text");
      expect(edited.status).toBe("open");
      expect(edited.reply).toBe("kept");
      expect(readNotes(root)[0]).toMatchObject({ status: "open", text: "new text", reply: "kept" });
      // Close sends text and reply as undefined; the text must survive or formatNotes throws
      const closed = updateNote(root, 1, { status: "done", reply: undefined, text: undefined });
      expect(closed.status).toBe("done");
      expect(closed.text).toBe("new text");
      expect(closed.reply).toBe("kept");
    } finally {
      rmSync(root, { recursive: true });
    }
  });
});
