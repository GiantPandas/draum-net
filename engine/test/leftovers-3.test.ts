import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { HABIT_RULES } from "../src/node/habits.ts";
import { runJob, type Job, type JobResult } from "../src/node/jobs.ts";
import { PKG_ROOT } from "../src/node/paths.ts";
import { startServer, type Running } from "../src/node/server.ts";

/**
 * Phase 3 leftovers, on copies of test/fixtures/leftovers3: the playtest-await rule leaves the synchronous t.* helpers
 * alone, the module-state message says what keeps module state, each misspelt action or sound gets its own warning,
 * hooks that throw in a playtest are reported, and nodes made with `new` (and autoloads) get the reserved-field error.
 */

const FIXTURE = path.join(PKG_ROOT, "test", "fixtures", "leftovers3");
type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;

interface Summary {
  prints: { t: number; text: string }[];
  warnings: { t: number; text: string; rule?: string; at?: string }[];
  errors: { message: string; at?: string; count: number; during?: string; node?: string }[];
}

beforeAll(() => {
  if (!existsSync(path.join(PKG_ROOT, "dist", "lib", "page.js"))) throw new Error("build the engine first: npm run build");
});

/** A copy of a game folder (changed by `edit` first) with a server on it, and its jobs. */
async function open(dir: string, edit?: (root: string) => void) {
  const root = mkdtempSync(path.join(tmpdir(), "draum-leftovers3-"));
  cpSync(dir, root, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) });
  edit?.(root);
  const server: Running = await startServer({ root });
  const job = (j: JobInput): Promise<JobResult> => runJob({ renderer: server.renderer, root }, { cwd: root, ...j } as Job);
  /** A run's summary, its trace events and the trace file. */
  const run = async (j: JobInput) => {
    const r = await job(j);
    const file = path.join(root, r.files!.find((f) => f.endsWith(".json"))!);
    const t = JSON.parse(readFileSync(file, "utf8"));
    return { s: t.summary as Summary, events: t.events as { kind: string; text?: string; rule?: string; at?: string }[], file, r };
  };
  return { root, job, run, close: () => server.close() };
}

/** The 1-based line of the first line of a fixture file that has `text`, and the column where it starts. */
function lineOf(file: string, text: string): string {
  const lines = readFileSync(path.join(FIXTURE, file), "utf8").split("\n");
  const i = lines.findIndex((l) => l.includes(text));
  if (i < 0) throw new Error(`${file} has no ${text}`);
  return `${file}:${i + 1}:${lines[i].indexOf(text) + 1}`;
}

/** The file:line:column of `part` on the first line of a fixture file that has `line`. */
function siteOf(file: string, line: string, part: string): string {
  const site = lineOf(file, line);
  const text = readFileSync(path.join(FIXTURE, file), "utf8").split("\n")[Number(site.split(":")[1]) - 1];
  return `${site.replace(/:\d+$/, "")}:${text.indexOf(part) + 1}`;
}

const count = (text: string, part: string) => text.split(part).length - 1;

describe("playtest-await (1)", () => {
  it("t.key, t.click, t.pointer and t.wheel need no await; a t.wait without one is still flagged", async () => {
    const g = await open(FIXTURE, (root) =>
      writeFileSync(path.join(root, "playtests", "unawaited.test.js"), "import { test } from 'draum/test';\n\ntest('waits', async (t) => {\n  t.wait(1);\n});\n"),
    );
    try {
      const check = await g.job({ kind: "check" });
      expect(check.text).not.toContain("playtests/sync.test.js");
      expect(check.text).toContain(`  error  playtests/unawaited.test.js:4:3  playtest-await: ${HABIT_RULES["playtest-await"].message}\n`);
      expect(count(check.text, "playtest-await:")).toBe(1);
      const play = await g.job({ kind: "playtest", files: ["playtests/sync.test.js"] });
      expect(play.ok, play.text).toBe(true);
      expect(play.text).toContain("✓ key, click, pointer and wheel need no await");
    } finally {
      await g.close();
    }
  });
});

describe("module state (2)", () => {
  const MESSAGE =
    "module state lasts as long as the page: reloadCurrentScene, changeScene and t.start() keep it. Each run, playtest test and replay, and the studio's Restart, start a fresh page. Keep game state on a node or an autoload";

  it("check prints the message at the hook that changes module state", async () => {
    expect(HABIT_RULES["module-state"].message).toBe(MESSAGE);
    const g = await open(FIXTURE);
    try {
      const check = await g.job({ kind: "check" });
      expect(check.text).toContain(`  info  ${lineOf("scripts/counter.js", "made++")}  module-state: ${MESSAGE}\n`);
    } finally {
      await g.close();
    }
  });

  it("holds when run: reloadCurrentScene, changeScene and t.start() keep the value; the next test, a second run and a replay start fresh", async () => {
    const g = await open(FIXTURE);
    try {
      // the first test sees 1, 2, 3 and 4 through a reload, a scene change and a t.start(); the second sees 1
      const play = await g.job({ kind: "playtest", files: ["playtests/module.test.js"] });
      expect(play.ok, play.text).toBe(true);
      expect(play.text).toContain("✓ reloadCurrentScene, changeScene and t.start() keep module state");
      expect(play.text).toContain("✓ the next test starts on a fresh page");
      const first = await g.run({ kind: "run", seconds: 0.5 });
      const second = await g.run({ kind: "run", seconds: 0.5 });
      const replay = await g.run({ kind: "run", replay: first.file });
      for (const r of [first, second, replay]) expect(r.s.prints.map((p) => p.text)).toEqual(["made 1"]);
    } finally {
      await g.close();
    }
  });
});

describe("one warning per misspelt name (3)", () => {
  it("two misspelt actions or sounds at one call site give one warning each; a name asked every tick for 2 s gives one", async () => {
    const g = await open(FIXTURE);
    try {
      const { events, r } = await g.run({ kind: "run", seconds: 2, scene: "scenes/names.scene.js" });
      const warned = (rule: string) =>
        events.filter((e) => e.kind === "warn" && e.rule === rule).map((e) => `${e.at} ${[...(e.text ?? "").matchAll(/"(\w+)"/g)].map((m) => m[1]).join(" ")}`);
      const both = lineOf("scripts/names.js", "isActionPressed(this.flip").replace(/:\d+$/, "");
      const one = lineOf("scripts/names.js", "isActionPressed(this.other").replace(/:\d+$/, "");
      const axis = lineOf("scripts/names.js", "getAxis").replace(/:\d+$/, "");
      const actions = warned("unknown-action");
      // in the order they were asked: the first tick asks jmup, jmpu, then lfet and rigth in one call; the second jupm
      expect(actions).toEqual([`${both}:11 jmup`, `${one}:11 jmpu`, `${axis}:11 lfet rigth`, `${both}:11 jupm`]);
      const sound = lineOf("scripts/names.js", "playSound(this.flip").replace(/:\d+$/, "");
      const soundOne = lineOf("scripts/names.js", "playSound(this.other").replace(/:\d+$/, "");
      expect(warned("unknown-sound")).toEqual([`${sound}:15 jmup`, `${soundOne}:15 jmpu`, `${sound}:15 jupm`]);
      const texts = events.filter((e) => e.kind === "warn").map((e) => e.text);
      expect(texts).toContain(`no action "jupm" in game.js input (actions: jump, restart) at ${both}:11`);
      expect(texts).toContain(`no sound "jupm" in game.js sounds (sounds: jump) at ${sound}:15`);
      // the studio's Console prints an event's name before its text: a warning has none
      expect(events.filter((e) => e.kind === "warn" && "name" in e)).toEqual([]);
      // the run's habits block names both names one getAxis call asked for
      expect(r.text).toContain(`  warning  ${axis}:11  unknown-action: no actions "lfet", "rigth" in game.js input (actions: jump, restart) at ${axis}:11\n`);
    } finally {
      await g.close();
    }
  });

  it("check, and the habits block of a run, name both string literals of a `?:` at one call site, each at its own column", async () => {
    const g = await open(FIXTURE);
    try {
      const lines = [
        `  warning  ${siteOf("scripts/names.js", "isActionPressed(this.flip", "'jmup'")}  unknown-action: no action "jmup" in game.js input (actions: jump, restart)\n`,
        `  warning  ${siteOf("scripts/names.js", "isActionPressed(this.flip", "'jupm'")}  unknown-action: no action "jupm" in game.js input (actions: jump, restart)\n`,
        `  warning  ${siteOf("scripts/names.js", "playSound(this.flip", "'jmup'")}  unknown-sound: no sound "jmup" in game.js sounds (sounds: jump)\n`,
        `  warning  ${siteOf("scripts/names.js", "playSound(this.flip", "'jupm'")}  unknown-sound: no sound "jupm" in game.js sounds (sounds: jump)\n`,
      ];
      const check = await g.job({ kind: "check" });
      const run = await g.job({ kind: "run", seconds: 0.5, scene: "scenes/names.scene.js" });
      for (const text of [check.text, run.text]) {
        for (const l of lines) expect(text).toContain(l);
        // the run's warnings at those two lines are the static ones'
        expect(text).not.toContain(`${lineOf("scripts/names.js", "isActionPressed(this.flip")}  unknown-action:`);
        expect(text).not.toContain(`${lineOf("scripts/names.js", "playSound(this.flip")}  unknown-sound:`);
      }
    } finally {
      await g.close();
    }
  });
});

describe("errors in a playtest (4)", () => {
  it("a throw in process and one in a setTimeout callback: the test fails with the first, and each is in its log once with its file:line", async () => {
    const g = await open(FIXTURE);
    try {
      const play = await g.job({ kind: "playtest", files: ["playtests/throws.test.js"] });
      expect(play.ok).toBe(false);
      const timer = lineOf("scripts/thrower.js", "setTimeout(");
      const thrown = lineOf("scripts/thrower.js", "= 1");
      const broke = lineOf("scripts/thrower.js", "new Error");
      expect(play.text).toContain("  ✗ a hook and a setTimeout callback throw  (game time 0.50 s over 2 starts, ");
      expect(play.text).toContain(
        `\n      the game threw: TypeError: Cannot set properties of null (setting 'x') (Main/Thrower, in a setTimeout set at ${timer} by Thrower) in start 2 of 2, at 0.10 s\n      at ${thrown}\n`,
      );
      expect(play.text).toContain(`\n           0.10 s  error: Main/Thrower: in a setTimeout set at ${timer} by Thrower: TypeError: Cannot set properties of null (setting 'x') (${thrown})\n`);
      // process throws every tick from 0.20 s to 0.50 s: its line is followed by the count; the setTimeout threw once
      expect(play.text).toContain(`\n           0.20 s  error: Main/Thrower: in process: process broke (${broke})\n           0.20 s  the error above happened 18 times\n`);
      expect(count(play.text, "the error above happened")).toBe(1);
      // once each in the log (the first is the test's result too); no console or page error lines repeat them
      expect(count(play.text, "process broke")).toBe(1);
      expect(count(play.text, "Cannot set properties of null")).toBe(2);
      expect(play.text).not.toContain("console error:");
      expect(play.text).not.toContain("page error:");
      expect(play.text).toMatch(/\n0 passed, 1 failed$/);
    } finally {
      await g.close();
    }
  });
});

describe("reserved field names on nodes made with new (5)", () => {
  it("a node made with `new` in a script, added with this.add or addChild, gets the reserved-field error once for its class", async () => {
    const g = await open(FIXTURE);
    try {
      const { s, r } = await g.run({ kind: "run", seconds: 0.5, scene: "scenes/spawn.scene.js" });
      // Spawner's this.add(new Enemy()) and Adder's this.addChild(new Enemy()): one error, made twice. Its site is the
      // field's, in the message as for a scene's node(Enemy): the class line of the stack is not a second one
      const message = `${lineOf("scripts/spawner.js", "userData = ")}: Enemy's field "userData" is the Object3D userData the engine and three.js use; rename it (enemyUserData)`;
      expect(s.errors.map((e) => [e.message, e.at, e.count, e.node, e.during])).toEqual([[message, undefined, 2, "Main/Spawner", "ready"]]);
      expect(r.text).toContain(`\nerrors (1):\n  ${message}  (Main/Spawner, in ready)  ×2 from 0.00 s\n`);
    } finally {
      await g.close();
    }
  });

  it("an anonymous class goes by the class it extends, as check names it, with its field's line", async () => {
    const anon = "import { Node3D } from 'draum';\n\nexport class Anon extends Node3D {\n  ready() {\n    this.addChild(new (class extends Node3D {\n      children = [];\n    })());\n  }\n}\n";
    const scene =
      "import { node, Node3D } from 'draum';\nimport { Anon } from '../scripts/anon.js';\n\nexport default node(Node3D, { name: 'Main' }, [node(Anon, { name: 'Anon' })]);\n";
    const g = await open(FIXTURE, (root) => {
      writeFileSync(path.join(root, "scripts", "anon.js"), anon);
      writeFileSync(path.join(root, "scenes", "anon.scene.js"), scene);
    });
    try {
      const text = `Node3D's field "children" is the Object3D children the engine and three.js use; rename it (node3DChildren)`;
      const { s, r } = await g.run({ kind: "run", seconds: 0.5, scene: "scenes/anon.scene.js" });
      expect(s.errors.map((e) => [e.message, e.at, e.count, e.node, e.during])).toEqual([[`scripts/anon.js:6:7: ${text}`, undefined, 1, "Main/Anon", "ready"]]);
      expect(r.text).toContain(`  error  scripts/anon.js:6:7  reserved-field: ${text}\n`);
    } finally {
      await g.close();
    }
  });

  it("`new Enemy()` in a playtest fails the test with the field's site only", async () => {
    const g = await open(FIXTURE, (root) =>
      writeFileSync(
        path.join(root, "playtests", "direct.test.js"),
        "import { test } from 'draum/test';\nimport { Enemy } from '../scripts/spawner.js';\n\ntest('new Enemy in the test', async (t) => {\n  t.tree.root.addChild(new Enemy());\n});\n",
      ),
    );
    try {
      const play = await g.job({ kind: "playtest", files: ["playtests/direct.test.js"] });
      expect(play.ok).toBe(false);
      const message = `${lineOf("scripts/spawner.js", "userData = ")}: Enemy's field "userData" is the Object3D userData the engine and three.js use; rename it (enemyUserData)`;
      expect(play.text).toContain(`\n  ✗ new Enemy in the test  (`);
      expect(play.text).toContain(`\n      Error: ${message}\n`);
      // the class line of its stack is not a second site
      expect(play.text).not.toMatch(/\n {6}at /);
    } finally {
      await g.close();
    }
  });

  it("an autoload class gets it too", async () => {
    const g = await open(FIXTURE, (root) => {
      const game = path.join(root, "game.js");
      writeFileSync(game, `import { Saver } from './scripts/saver.js';\n${readFileSync(game, "utf8")}\nexport const autoload = { Saver };\n`);
    });
    try {
      const { s, r } = await g.run({ kind: "run", seconds: 0.5 });
      const message = `${lineOf("scripts/saver.js", "id = 7")}: Saver's field "id" is the Object3D id the engine and three.js use; rename it (saverId)`;
      expect(s.errors.map((e) => [e.message, e.at, e.count, e.during])).toEqual([[message, undefined, 1, 'making the autoload "Saver"']]);
      expect(r.text).toContain(`\nerrors (1):\n  ${message}  (in making the autoload "Saver")  at 0.00 s\n`);
    } finally {
      await g.close();
    }
  });
});

describe("chest-run and horde", () => {
  it.each(["chest-run", "horde"])("%s: check has no warnings and the playtests pass", async (name) => {
    const g = await open(path.join(PKG_ROOT, "examples", name));
    try {
      const check = await g.job({ kind: "check" });
      expect(check.ok, check.text).toBe(true);
      expect(check.text).toContain("no errors, 0 warnings");
      expect(check.text).not.toContain("habits:");
      const play = await g.job({ kind: "playtest" });
      expect(play.ok, play.text).toBe(true);
      expect(play.text).not.toContain("failed");
    } finally {
      await g.close();
    }
  });
});
