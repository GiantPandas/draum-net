import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildGame } from "../src/node/build.ts";
import { runJob, type Job } from "../src/node/jobs.ts";
import { PKG_ROOT } from "../src/node/paths.ts";
import { glArgs } from "../src/node/renderer.ts";
import { startServer, type Running } from "../src/node/server.ts";

/**
 * End to end: the fixture game (test/fixtures/engine) and the starter run in headless Chromium through the same jobs,
 * server and CLI a person and an agent use. The fixture's playtests check the engine itself inside the browser.
 */

const run = promisify(execFile);
const CLI = path.join(PKG_ROOT, "bin", "draum.js");

function copy(src: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), "draum-e2e-"));
  cpSync(src, dir, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) });
  return dir;
}

/** PNG width and height from its header. */
function pngSize(file: string): [number, number] {
  const b = readFileSync(file);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

let root: string;
let server: Running;
type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;
const job = (j: JobInput) => runJob({ renderer: server.renderer, root }, { cwd: root, ...j } as Job);

beforeAll(async () => {
  if (!existsSync(path.join(PKG_ROOT, "dist", "lib", "page.js"))) throw new Error("build the engine first: npm run build");
  root = copy(path.join(PKG_ROOT, "test", "fixtures", "engine"));
  server = await startServer({ root });
});

afterAll(async () => {
  await server?.close();
});

describe("jobs", () => {
  it("check loads the game and reports the broken asset", async () => {
    const r = await job({ kind: "check" });
    expect(r.ok).toBe(false);
    expect(r.text).toContain("Engine fixture");
    expect(r.text).toMatch(/ok\s+assets\/box\.asset\.js/);
    expect(r.text).toMatch(/broken assets\/broken\.asset\.js/);
    expect(r.text).toContain("this asset is broken on purpose");
    expect(r.text).toContain("not ok: 1 broken asset");
  });

  it("run reports signals, nodes and traces, and two runs are the same", async () => {
    const spec = { kind: "run" as const, seconds: 3, input: { hold: [{ action: "right", from: 0.5 }] }, trace: ["Walker.position.x", "@counters"] };
    const a = await job(spec);
    expect(a.ok).toBe(true);
    expect(a.text).toContain("Trigger.bodyEntered");
    expect(a.text).toMatch(/Main\/Walker {2}Walker: CharacterBody3D {2}at \(/);
    expect(a.text).toMatch(/@counters/);
    const b = await job(spec);
    const traces = readdirSync(path.join(root, ".draum", "traces")).sort();
    const [ta, tb] = traces.slice(-2).map((f) => JSON.parse(readFileSync(path.join(root, ".draum", "traces", f), "utf8")));
    expect(tb.events).toEqual(ta.events);
    expect(tb.summary.nodes).toEqual(ta.summary.nodes);
    expect(tb.summary.samples).toEqual(ta.summary.samples);
    expect(b.text.split("\n").filter((l) => l.includes("Walker"))).toEqual(a.text.split("\n").filter((l) => l.includes("Walker")));
  });

  it("a run replays from its trace file to the same state", async () => {
    await job({ kind: "run", seconds: 2, input: { hold: [{ action: "right", from: 0, to: 1.2 }], press: [{ action: "left", at: 1.5 }] } });
    const last = readdirSync(path.join(root, ".draum", "traces")).sort().at(-1)!;
    const original = JSON.parse(readFileSync(path.join(root, ".draum", "traces", last), "utf8"));
    const r = await job({ kind: "run", replay: path.join(".draum", "traces", last) });
    expect(r.text).toContain("replay of");
    const again = JSON.parse(readFileSync(path.join(root, ".draum", "traces", readdirSync(path.join(root, ".draum", "traces")).sort().at(-1)!), "utf8"));
    expect(again.summary.ticks).toBe(original.summary.ticks);
    expect(again.summary.nodes).toEqual(original.summary.nodes);
  });

  it("a held strength reaches Input.getAxis", async () => {
    const r = await job({ kind: "run", seconds: 1, input: { hold: [{ action: "right", from: 0, strength: 0.5 }] }, trace: ["Walker.velocity.x"] });
    expect(r.text).toMatch(/\n\s+1\s+2\s*\n/);
  });

  it("refuses an action the game does not have", async () => {
    await expect(job({ kind: "run", seconds: 1, input: { hold: [{ action: "fly", from: 0 }] } })).rejects.toThrow(/no action "fly".*left, right, jump/);
  });

  it("see writes one frame, or a strip of frames", async () => {
    const one = await job({ kind: "see", at: [1], out: "shots/one.png" });
    expect(one.ok).toBe(true);
    expect(pngSize(path.join(root, "shots", "one.png"))).toEqual([640, 360]);
    const strip = await job({ kind: "see", at: [0, 1, 2], out: "shots/strip.png" });
    expect(strip.text).toContain("3 frames at 0, 1, 2 s");
    const [w, h] = pngSize(path.join(root, "shots", "strip.png"));
    expect(w).toBeGreaterThan(3 * 320);
    expect(h).toBeGreaterThan(180);
    const cam = await job({ kind: "see", at: [0.5], camera: { position: [0, 20, 20], target: [0, 0, 0] }, out: "shots/cam.png" });
    expect(cam.text).toContain("own camera");
  });

  it("playtest runs the engine's own tests in the browser and reports failures with their line", async () => {
    const r = await job({ kind: "playtest" });
    expect(r.ok).toBe(false);
    expect(r.text).toContain("✓ a rigid body falls and comes to rest on the ground");
    expect(r.text).toContain("✓ assets load with params, play clips, and a broken one does not stop the game");
    expect(r.text).toContain("✓ a capsule on a lift moving along X rides it every tick");
    expect(r.text).toContain("✗ a failing expectation fails the test");
    expect(r.text).toMatch(/expected 1 to be 2\n\s+at playtests\/engine\.test\.js:\d+/);
    expect(r.text).toMatch(/\n43 passed, 1 failed$/);
    const only = await job({ kind: "playtest", grep: "raycast" });
    expect(only.ok).toBe(true);
    expect(only.text).toMatch(/1 passed$/);
  });

  for (const [game, passed] of [
    ["chest-run", 9],
    ["horde", 5],
  ] as const) {
    it(`the ${game} example's playtests pass`, async () => {
      const dir = copy(path.join(PKG_ROOT, "examples", game));
      const s = await startServer({ root: dir });
      try {
        const r = await runJob({ renderer: s.renderer, root: dir }, { cwd: dir, kind: "playtest" });
        expect(r.text).toMatch(new RegExp(`\\n${passed} passed$`));
        expect(r.ok).toBe(true);
      } finally {
        await s.close();
      }
    });
  }
});

describe("the server", () => {
  it("refuses other host names (DNS rebinding) and writes without the header", async () => {
    // fetch drops a Host header it is given, so this one goes out by hand
    const status = (host: string) =>
      new Promise<number>((ok, fail) => {
        const req = request(`${server.url}/api/ping`, { headers: { host } }, (res) => {
          res.resume();
          ok(res.statusCode ?? 0);
        });
        req.on("error", fail);
        req.end();
      });
    expect(await status("evil.example")).toBe(403);
    expect(await status(`localhost:${server.port}`)).toBe(200);
    const noHeader = await fetch(`${server.url}/api/notes`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "x" }) });
    expect(noHeader.status).toBe(403);
    const ok = await fetch(`${server.url}/api/notes`, { method: "POST", headers: { "content-type": "application/json", "x-draum": "1" }, body: JSON.stringify({ text: "the jump is floaty", node: "Main/Walker", at: { t: 1, tick: 60 } }) });
    expect(ok.status).toBe(200);
    expect(readFileSync(path.join(root, "game.feedback.md"), "utf8")).toContain("the jump is floaty");
    const job = await fetch(`${server.url}/api/job`, { method: "POST", headers: { "content-type": "application/json", "x-draum": "1" }, body: JSON.stringify({ kind: "check" }) });
    expect(job.status).toBe(401);
  });

  it("does not listen off loopback without a password, and asks for it when there is one", async () => {
    await expect(startServer({ root, host: "0.0.0.0" })).rejects.toThrow(/DRAUM_PASSWORD/);
    const s = await startServer({ root, password: "correct horse" });
    try {
      expect((await fetch(`${s.url}/api/ping`)).status).toBe(401);
      expect((await fetch(`${s.url}/`, { redirect: "manual" })).headers.get("location")).toBe("/login");
      const wrong = await fetch(`${s.url}/login`, { method: "POST", body: "password=nope", headers: { "content-type": "application/x-www-form-urlencoded" }, redirect: "manual" });
      expect(wrong.status).toBe(401);
      const right = await fetch(`${s.url}/login`, { method: "POST", body: "password=correct+horse", headers: { "content-type": "application/x-www-form-urlencoded" }, redirect: "manual" });
      expect(right.status).toBe(302);
      const cookie = right.headers.get("set-cookie")!.split(";")[0];
      expect((await fetch(`${s.url}/api/ping`, { headers: { cookie } })).status).toBe(200);
      expect((await fetch(`${s.url}/api/ping`, { headers: { authorization: "Bearer correct horse" } })).status).toBe(200);
    } finally {
      await s.close();
    }
  });
});

describe("the CLI", () => {
  it("init writes a starter game whose check and playtests pass", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "draum-init-"));
    const env = { ...process.env, DRAUM_NO_WARM: "1" };
    await run(process.execPath, [CLI, "init", dir], { env });
    const guide = readFileSync(path.join(dir, "AGENTS.md"), "utf8");
    expect(guide).toContain("## Games (draum)");
    expect(guide).toContain("## 3D assets (skap)");
    const check = await run(process.execPath, [CLI, "check"], { cwd: dir, env });
    expect(check.stdout).toMatch(/\nok\n?$/);
    const tests = await run(process.execPath, [CLI, "playtest"], { cwd: dir, env });
    expect(tests.stdout).toMatch(/2 passed/);
    const r = await run(process.execPath, [CLI, "run", "--seconds", "2", "--hold", "right", "--trace", "Player.coins"], { cwd: dir, env });
    expect(r.stdout).toContain("Coin1.bodyEntered");
    expect(r.stdout).toContain('#coins "1"');
  });

  it("exits 1 with the error when the game throws", async () => {
    const dir = copy(path.join(PKG_ROOT, "templates", "starter"));
    const p = path.join(dir, "scripts", "coin.js");
    const { writeFileSync } = await import("node:fs");
    writeFileSync(p, readFileSync(p, "utf8").replace("this.rotation.y += dt * 2.5;", "this.rotation.y += dt * spin;"));
    const env = { ...process.env, DRAUM_NO_WARM: "1" };
    const err = await run(process.execPath, [CLI, "run", "--seconds", "1"], { cwd: dir, env }).catch((e) => e as { code: number; stderr: string });
    expect((err as { code: number }).code).toBe(1);
    expect((err as { stderr: string }).stderr).toMatch(/scripts\/coin\.js:\d+:\d+ {2}ReferenceError: spin is not defined {2}\(Main\/Coin1, in process\) {2}×180 from 0\.00 s/);
  });
});

describe("build", () => {
  it("bundles a game that plays from a static server", async () => {
    const dir = copy(path.join(PKG_ROOT, "templates", "starter"));
    const out = path.join(dir, "dist");
    const r = await buildGame(dir, out);
    expect(r.ok).toBe(true);
    expect(existsSync(path.join(out, "index.html"))).toBe(true);
    expect(existsSync(path.join(out, "ui.html"))).toBe(true);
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
    await new Promise<void>((ok) => http.listen(0, "127.0.0.1", ok));
    const port = (http.address() as { port: number }).port;
    const browser = await chromium.launch({ args: glArgs() });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(`http://127.0.0.1:${port}/`);
      expect(await page.evaluate(() => window.draumReady)).toEqual({ ok: true });
      await page.waitForFunction(() => (window.draum?.status().tick ?? 0) > 10);
      expect(await page.evaluate(() => document.querySelector("#coins")?.textContent)).toBe("0");
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
      http.close();
    }
  });
});
