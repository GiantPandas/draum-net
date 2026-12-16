import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runJob, type Job, type JobResult } from "../src/node/jobs.ts";
import { PKG_ROOT } from "../src/node/paths.ts";
import { startServer, type Running } from "../src/node/server.ts";

/**
 * A game that does not load says where: the scene that did not load and the line of the file it imports that broke it
 * (an import from outside the game folder, a syntax error, a name draum does not export). Console errors print next
 * to the errors of the run.
 */

const FIXTURES = path.join(PKG_ROOT, "test", "fixtures");
type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;

/** A copy of a game folder, changed by `edit`, with a server on it. */
async function open(dir: string, edit: (root: string) => void = () => undefined) {
  const root = mkdtempSync(path.join(tmpdir(), "draum-load-"));
  cpSync(dir, root, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) });
  edit(root);
  const server: Running = await startServer({ root });
  const job = (j: JobInput): Promise<JobResult> => runJob({ renderer: server.renderer, root }, { cwd: root, ...j } as Job);
  return { root, job, close: () => server.close() };
}

/** Replaces text in a file of the game. */
function change(root: string, file: string, from: string, to: string) {
  const p = path.join(root, file);
  const text = readFileSync(p, "utf8");
  expect(text).toContain(from);
  writeFileSync(p, text.replace(from, to));
}

describe("load errors", () => {
  it("h12_cdn: run, tree and inspect name the import from outside the game folder in the scene's error", async () => {
    const g = await open(path.join(FIXTURES, "habits", "h12_cdn"));
    try {
      // the scene by its path in the game folder, once, with the import that broke it
      const line = '\n  the scene "scenes/probe.scene.js" did not load: scripts/probe.js:2:1: import "https://unpkg.com/three@0.160.0/build/three.module.js": a game can import draum, draum/test, three,';
      for (const j of [{ kind: "run", seconds: 0.5 }, { kind: "tree" }, { kind: "inspect", node: "Probe" }] as JobInput[]) {
        const r = await g.job(j);
        expect(r.ok).toBe(false);
        expect(r.text).toContain(`\nload errors:${line}`);
        expect(r.text.split("scripts/probe.js:2:1").length).toBe(2);
        expect(r.text).not.toContain("changeScene: no scene");
        expect(r.text).not.toContain("http://");
        expect(r.text.split('the scene "scenes/probe.scene.js" did not load').length).toBe(2);
      }
      // each test's log names the scene by its path too
      const playtest = await g.job({ kind: "playtest" });
      expect(playtest.text).toContain('\n           0.00 s  error: the scene "scenes/probe.scene.js" did not load: scripts/probe.js:2:1: import "https://unpkg.com/three@0.160.0/build/three.module.js": a game can import');
      expect(playtest.text).not.toContain("http://");
    } finally {
      await g.close();
    }
  });

  it("a test file that does not load names its path and the line that broke it, under the file", async () => {
    const g = await open(path.join(FIXTURES, "storage"), (root) => change(root, "playtests/starts.test.js", "import { test } from 'draum/test';\n", "import { test } from 'draum/test';\nimport './missing.js';\n"));
    try {
      const r = await g.job({ kind: "playtest" });
      expect(r.ok).toBe(false);
      expect(r.text).toContain(
        [
          "\nplaytests/starts.test.js",
          "  playtests/starts.test.js did not load: TypeError: Failed to fetch dynamically imported module: playtests/starts.test.js",
          '    playtests/starts.test.js:2:1  import "./missing.js": no such file (playtests/missing.js)\n',
        ].join("\n"),
      );
      expect(r.text).not.toContain("http://");
      // once, under the file: not in the load errors
      expect(r.text).not.toContain("load errors:");
      expect(r.text.split('import "./missing.js"').length).toBe(2);
    } finally {
      await g.close();
    }
  });

  it("a syntax error in a script names its line and column", async () => {
    const g = await open(path.join(FIXTURES, "syntax_error"));
    try {
      const r = await g.job({ kind: "run", seconds: 0.5 });
      expect(r.ok).toBe(false);
      expect(r.text).toContain(`load errors:\n  the scene "scenes/main.scene.js" did not load: scripts/runner.js:36:83: SyntaxError: Unexpected token '}'\n`);
      expect(r.text).not.toContain("\n    scripts/runner.js:36:83  Unexpected token");
    } finally {
      await g.close();
    }
  });

  it("a name draum does not export names the import; check counts the load errors", async () => {
    const g = await open(path.join(PKG_ROOT, "examples", "chest-run"), (root) => change(root, "scripts/coin.js", "import { ", "import { Nope, "));
    try {
      const run = await g.job({ kind: "run", seconds: 0.5 });
      expect(run.text).toContain('\n  the scene "scenes/level1.scene.js" did not load: scripts/coin.js:1:10: "Nope" is not exported by draum\n');
      // V8's own text of the same error is not printed again
      expect(run.text).not.toContain("does not provide an export named");
      const check = await g.job({ kind: "check" });
      expect(check.ok).toBe(false);
      expect(check.text).toContain('\nload errors:\n  the scene "scenes/coin.scene.js" did not load: scripts/coin.js:1:10: "Nope" is not exported by draum\n');
      expect(check.text).not.toContain("game.main: no scene");
      expect(check.text).toMatch(/\nnot ok: 2 load errors$/);
    } finally {
      await g.close();
    }
    const one = await open(path.join(FIXTURES, "storage"), (root) => change(root, "scripts/probe.js", "import { Node3D }", "import { Nope, Node3D }"));
    try {
      const check = await one.job({ kind: "check" });
      expect(check.text).toContain('\nload errors:\n  the scene "scenes/main.scene.js" did not load: scripts/probe.js:1:10: "Nope" is not exported by draum\n');
      expect(check.text).toMatch(/\nnot ok: 1 load error$/);
    } finally {
      await one.close();
    }
  });
});

describe("games written before the rename", () => {
  it("an import of idavoll or dvalin names its new name, draum or skap", async () => {
    const g = await open(path.join(PKG_ROOT, "examples", "chest-run"), (root) => {
      change(root, "scripts/coin.js", "from 'draum'", "from 'idavoll'");
      change(root, "playtests/coins.test.js", "from 'draum/test'", "from 'idavoll/test'");
      change(root, "assets/chest.asset.js", "from 'skap/kit'", "from 'dvalin/kit'");
    });
    try {
      const check = await g.job({ kind: "check" });
      expect(check.ok).toBe(false);
      expect(check.text).toContain('scripts/coin.js:1:1  import "idavoll": idavoll was renamed draum, so import "draum"');
      expect(check.text).toContain('playtests/coins.test.js:1:1  import "idavoll/test": idavoll was renamed draum, so import "draum/test"');
      expect(check.text).toMatch(/assets\/chest\.asset\.js:\d+:1  import "dvalin\/kit": dvalin was renamed skap, so import "skap\/kit"/);
      // any other import outside the list still gets the list
      change(g.root, "scripts/coin.js", "from 'idavoll'", "from 'idavollx'");
      const other = await g.job({ kind: "check" });
      expect(other.text).toContain('import "idavollx": a game can import draum, draum/test, three,');
    } finally {
      await g.close();
    }
  });
});

describe("missing files", () => {
  it("a 404 of a file the game loads outside fetch (an image in ui.html, an Image) is listed with its path", async () => {
    const g = await open(path.join(FIXTURES, "storage"), (root) => {
      writeFileSync(path.join(root, "ui.html"), '<img id="logo" src="images/logo.png">\n');
      change(root, "scripts/probe.js", "  ready() {\n", "  ready() {\n    new Image().src = 'textures/missing.png';\n");
    });
    try {
      for (const j of [{ kind: "run", seconds: 0.5 }, { kind: "check" }] as JobInput[]) {
        const r = await g.job(j);
        expect(r.text).toMatch(/\nmissing files: images\/logo\.png ×\d+, textures\/missing\.png ×\d+\n/);
      }
    } finally {
      await g.close();
    }
  });
});

describe("console errors", () => {
  it("print next to the errors of run and check, and once under the test in playtest", async () => {
    const g = await open(path.join(FIXTURES, "storage"), (root) => {
      change(root, "scripts/probe.js", "  process() {\n", '  process() {\n    if (this.tree.tick === 5) {\n      console.error("probe says no");\n      throw new Error("boom");\n    }\n');
      writeFileSync(path.join(root, "playtests", "logs.test.js"), "import { test } from 'draum/test';\n\ntest('runs past the error', async (t) => {\n  await t.wait(0.2);\n});\n");
    });
    try {
      const run = await g.job({ kind: "run", seconds: 0.5 });
      expect(run.text).toMatch(/\nerrors \(1\):\n {2}scripts\/probe\.js:\d+:\d+ {2}boom {2}\(Main\/Probe, in process\) {2}at 0\.08 s\nconsole errors:\n {2}probe says no {2}scripts\/probe\.js:\d+:\d+\n/);
      const check = await g.job({ kind: "check" });
      expect(check.text).toMatch(/\n {2}scripts\/probe\.js:\d+:\d+ {2}boom {2}\(Main\/Probe, in process\) {2}at 0\.08 s\nconsole errors:\n {2}probe says no {2}scripts\/probe\.js:\d+:\d+\n/);
      expect(check.text).toMatch(/\nnot ok: 1 error while running$/);
      const playtest = await g.job({ kind: "playtest", files: ["playtests/logs.test.js"] });
      // the game's console.error is in the test's log, so it is not printed again as a console error
      expect(playtest.text).toContain("\n           0.08 s  error: probe says no\n");
      expect(playtest.text).not.toContain("console error: probe says no");
    } finally {
      await g.close();
    }
  });
});
