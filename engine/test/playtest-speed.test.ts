import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runJob, type Job, type JobResult } from "../src/node/jobs.ts";
import { packageDir, PKG_ROOT } from "../src/node/paths.ts";
import { startServer, type Running } from "../src/node/server.ts";
import { LIBS } from "../src/shared/importmap.ts";

/**
 * What keeps a playtest's pages quick to boot, each test still in a fresh page (playtest-isolation.test.ts): pages
 * load Rapier's wasm as a file the browser compiles from its cache, and a job boots one page for each test it runs.
 */

type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;

const RAPIER = packageDir(LIBS.find((l) => l.prefix === "rapier")!.pkg);
const WASM = "dist/rapier_wasm3d_bg.wasm";

let root: string;
let server: Running;
const job = (j: JobInput): Promise<JobResult> => runJob({ renderer: server.renderer, root }, { cwd: root, ...j } as Job);
const get = (p: string) => fetch(server.url + p, { headers: { "x-draum-token": server.token } });

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), "draum-speed-"));
  cpSync(path.join(PKG_ROOT, "test", "fixtures", "storage"), root, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) });
  server = await startServer({ root });
});

afterAll(async () => {
  await server.close();
  rmSync(root, { recursive: true, force: true });
});

describe("Rapier's wasm", () => {
  it("the package's rapier.mjs inlines the same bytes as its wasm file", () => {
    const m = readFileSync(path.join(RAPIER, "dist/rapier.mjs"), "utf8").match(/\.toByteArray\("([A-Za-z0-9+/=]+)"\)\.buffer/);
    expect(Buffer.from(m![1], "base64").equals(readFileSync(path.join(RAPIER, WASM)))).toBe(true);
  });

  it("pages get rapier.mjs without the inlined copy, and the wasm file as application/wasm", async () => {
    const mjs = await (await get("/lib/rapier/dist/rapier.mjs")).text();
    expect(mjs.length).toBeLessThan(1_000_000);
    expect(mjs).toContain('new URL("rapier_wasm3d_bg.wasm", import.meta.url)');
    const wasm = await get(`/lib/rapier/${WASM}`);
    expect(wasm.headers.get("content-type")).toBe("application/wasm");
    expect(Buffer.from(await wasm.arrayBuffer()).equals(readFileSync(path.join(RAPIER, WASM)))).toBe(true);
  });

  it("a game's page loads the wasm file, and a body falls in a world of its own", async () => {
    writeFileSync(
      path.join(root, "playtests", "wasm.test.js"),
      [
        "import RAPIER from '@dimforge/rapier3d-compat';",
        "import { test } from 'draum/test';",
        "",
        "test('loads the wasm file', async (t) => {",
        "  t.expect(performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname)).toContain('/lib/rapier/dist/rapier_wasm3d_bg.wasm');",
        "  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });",
        "  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic());",
        "  world.createCollider(RAPIER.ColliderDesc.ball(0.5), body);",
        "  for (let i = 0; i < 10; i++) world.step();",
        "  t.expect(body.translation().y < 0).toBe(true);",
        "});",
        "",
      ].join("\n"),
    );
    const r = await job({ kind: "playtest", files: ["playtests/wasm.test.js"] });
    expect(r.text).toContain("✓ loads the wasm file");
    expect(r.ok).toBe(true);
  });
});

describe("a playtest job", () => {
  /** The pages the game booted in while fn ran: each page asks the server for the game once. */
  const boots = async (fn: () => Promise<JobResult>) => {
    const gen = async () => ((await (await get("/api/gen")).json()) as { gen: number }).gen;
    const before = await gen();
    expect((await fn()).ok).toBe(true);
    // a page booted ahead boots on as the job ends
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return (await gen()) - before - 1;
  };
  const files = ["playtests/main.test.js", "playtests/starts.test.js"];

  beforeAll(async () => {
    // the renderer learns the game's view (a page that opened at another size boots again)
    await job({ kind: "playtest", files });
  });

  it("boots one page for each test it runs, none after its last", async () => {
    expect(await boots(() => job({ kind: "playtest", files }))).toBe(3);
  });

  it("boots one page for one test", async () => {
    expect(await boots(() => job({ kind: "playtest", files: ["playtests/main.test.js"], grep: "reads the storage" }))).toBe(1);
  });

  it("prints under a test the rejections its end left unhandled, though its page goes back in the background", async () => {
    writeFileSync(
      path.join(root, "playtests", "late.test.js"),
      [
        "import { test } from 'draum/test';",
        "",
        "test('expects in a callback it does not wait for', async (t) => {",
        "  const probe = t.find('Probe');",
        "  Promise.resolve().then(() => t.expect(probe.readies).toBe(5));",
        "});",
        "",
        "test('rejects at its end', async (t) => {",
        "  await t.wait(0.1);",
        "  Promise.reject(new Error('rejected at the end'));",
        "});",
        "",
        "test('ends clean', async (t) => {",
        "  await t.wait(0.1);",
        "});",
        "",
      ].join("\n"),
    );
    const r = await job({ kind: "playtest", files: ["playtests/late.test.js"] });
    expect(r.text).toMatch(/\n {2}✓ expects in a callback it does not wait for .*\n {4}page error: TestFailure: expected 1 to be 5 {2}playtests\/late\.test\.js:5:\d+\n {2}✓ rejects at its end /);
    expect(r.text).toMatch(/\n {2}✓ rejects at its end .*\n {4}page error: rejected at the end {2}playtests\/late\.test\.js:10:\d+\n {2}✓ ends clean .*\n(?! {4}page error)/);
  });

  // A request outside the game folder fails at once, or the page's next navigation cancels it: either way it fails
  // before the page has left the game's document. (A file of the game folder asked for on the last tick may get no
  // answer before that navigation, so its 404 is not always known.)
  it("reports the blocked requests of a test's last tick and of its last line, though its page goes back in the background", async () => {
    writeFileSync(
      path.join(root, "scripts", "asker.js"),
      [
        "import { Node3D } from 'draum';",
        "",
        "/** Asks for a URL at the tick a test sets. */",
        "export class Asker extends Node3D {",
        "  askAt = -1;",
        "  url = '';",
        "  asked = false;",
        "",
        "  process() {",
        "    if (this.tree.tick !== this.askAt) return;",
        "    this.asked = true;",
        "    fetch(this.url).catch(() => {});",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
    writeFileSync(
      path.join(root, "scenes", "asks.scene.js"),
      [
        "import { node, Node3D, Camera3D } from 'draum';",
        "import { Asker } from '../scripts/asker.js';",
        "",
        "export default node(Node3D, { name: 'Main' }, [",
        "  node(Camera3D, { name: 'Camera', position: [0, 2, 6] }),",
        "  node(Asker, { name: 'Asker' }),",
        "]);",
        "",
      ].join("\n"),
    );
    writeFileSync(
      path.join(root, "playtests", "asks.test.js"),
      [
        "import { test } from 'draum/test';",
        "",
        "test('reaching the door loads the next level', async (t) => {",
        "  await t.start('scenes/asks.scene.js');",
        "  const a = t.find('Asker');",
        "  a.askAt = 30;",
        "  a.url = 'https://example.com/level2.json';",
        "  await t.until(() => a.asked);",
        "});",
        "",
        "test('asks outside on its last line', async (t) => {",
        "  await t.wait(0.1);",
        "  fetch('https://example.com/at-the-end').catch(() => {});",
        "});",
        "",
        "test('ends clean', async (t) => {",
        "  await t.wait(0.1);",
        "});",
        "",
      ].join("\n"),
    );
    const r = await job({ kind: "playtest", files: ["playtests/asks.test.js"] });
    expect(r.text).toContain("\n3 passed");
    expect(r.text).toContain("\nblocked requests (headless runs reach only the game folder): https://example.com/level2.json ×1, https://example.com/at-the-end ×1\n");
  });
});
