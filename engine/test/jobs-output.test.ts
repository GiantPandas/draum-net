import { cpSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildGame } from "../src/node/build.ts";
import { runJob, type Job, type JobResult } from "../src/node/jobs.ts";
import { PKG_ROOT } from "../src/node/paths.ts";
import { startServer, type Running } from "../src/node/server.ts";

/**
 * The lines run, tree, check and build print: perf and frames, the camera and raw lights, what the tree cleaned up,
 * requests outside the game folder, the habits block, check's repeatable line and plurals, and the size of a build.
 */

const FIXTURES = path.join(PKG_ROOT, "test", "fixtures");
const CHEST_RUN = path.join(PKG_ROOT, "examples", "chest-run");
type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;

/** A copy of a game folder with a server on it. */
async function open(dir: string) {
  const root = mkdtempSync(path.join(tmpdir(), "draum-output-"));
  cpSync(dir, root, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) && !f.endsWith(`${path.sep}dist`) });
  const server: Running = await startServer({ root });
  const job = (j: JobInput): Promise<JobResult> => runJob({ renderer: server.renderer, root }, { cwd: root, ...j } as Job);
  return { root, job, close: () => server.close() };
}

/** Runs jobs on a copy of a game and gives their texts. */
async function texts(dir: string, ...jobs: JobInput[]): Promise<string[]> {
  const g = await open(dir);
  try {
    const out: string[] = [];
    for (const j of jobs) out.push((await g.job(j)).text);
    return out;
  } finally {
    await g.close();
  }
}

/** The lines of a block: the line `head` and the indented lines under it. */
function block(text: string, head: string): string[] {
  const lines = text.split("\n");
  const i = lines.indexOf(head);
  expect(i).toBeGreaterThanOrEqual(0);
  const out: string[] = [];
  for (const l of lines.slice(i + 1)) {
    if (!l.startsWith("  ")) break;
    out.push(l);
  }
  return out;
}

describe("run and tree lines", () => {
  it("perf, frames, camera and cleanup", async () => {
    const [run, frames] = await texts(CHEST_RUN, { kind: "run", seconds: 3, input: { hold: [{ action: "right", from: 0.2 }] } }, { kind: "run", seconds: 1, frames: true });
    expect(run).toMatch(/\nperf: \d+\.\d{3} ms\/tick \(scripts \d+\.\d{3}, physics \d+\.\d{3}\); slowest tick \d+\.\d{2} ms at \d+\.\d{3} s; first tick \d+\.\d ms \(warm-up, not counted\); \d+ nodes, \d+ bodies\n/);
    expect(run).toContain("\ncamera: Camera3D Camera (Level/Camera)\n");
    expect(run).toMatch(/\ncleaned up: \d+ signal connections when their nodes left\n/);
    expect(frames).toMatch(/\nframes: \d+ drawn at 1280×720, \d+\.\d\d ms \(prepareRender \d+\.\d\d, render CPU \d+\.\d\d, GPU wait \d+\.\d\d\) per frame; slowest frame \d+\.\d\d ms at \d+\.\d{3} s; first frame \d+\.\d ms \(compiling shaders, not counted\); [\d,]+ draw calls and [\d,]+ triangles a frame \(most [\d,]+, [\d,]+\)\n/);
  });

  it("a raw camera and raw lights, in run and in tree; one node and no bodies", async () => {
    const [run, tree] = await texts(path.join(FIXTURES, "habits", "port_game"), { kind: "run", seconds: 0.2 }, { kind: "tree" });
    for (const t of [run, tree]) {
      expect(t).toMatch(/\ncamera: raw PerspectiveCamera in Main\/Runner at \(0, 5, 10\)\nlights: 2 raw lights \(the default light rig is off\)(\n|$)/);
    }
    const [none] = await texts(path.join(FIXTURES, "lint", "rules"), { kind: "run", seconds: 0.2 });
    expect(none).toContain("\ncamera: none, the default camera at (0, 6, 12)\n");
    expect(none).toMatch(/; 1 node, 0 bodies\n/);
  });

  it("what the tree cleaned up at scene changes", async () => {
    const [run] = await texts(path.join(FIXTURES, "lifetime"), { kind: "run", seconds: 3 });
    expect(run).toContain("\ncleaned up: 2 listeners and 2 signal connections when their nodes left; at scene changes 2 objects in tree.scene, 2 page elements, and the HUD (2 times)\n");
  });

  it("requests outside the game folder, with how many times", async () => {
    const [run] = await texts(path.join(FIXTURES, "habits", "h12_cdn"), { kind: "run", seconds: 0.5 });
    expect(run).toContain("\nblocked requests (headless runs reach only the game folder): https://unpkg.com/three@0.160.0/build/three.module.js ×1\n");
  });

  it("requests from a page, its worker and its sockets to other ports of the server's address are blocked, on IPv4 and IPv6", async () => {
    const hits: string[] = [];
    const other = createServer((req, res) => {
      hits.push(req.url ?? "");
      res.setHeader("access-control-allow-origin", "*");
      res.end("hello");
    });
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    const port = (other.address() as AddressInfo).port;
    const root = mkdtempSync(path.join(tmpdir(), "draum-output-"));
    cpSync(path.join(FIXTURES, "crypto_repeat"), root, { recursive: true });
    const url = `http://127.0.0.1:${port}`;
    const tryFetch = (label: string, to: string, done: string) => `fetch('${to}').then(() => ${done}('${label} ok'), () => ${done}('${label} failed'));`;
    writeFileSync(path.join(root, "scripts", "worker.js"), tryFetch("worker", `${url}/worker`, "postMessage") + "\n");
    writeFileSync(
      path.join(root, "scripts", "probe.js"),
      [
        "import { Node3D } from 'draum';",
        "window.results = [];",
        "const add = (r) => window.results.push(r);",
        tryFetch("page", `${url}/page`, "add"),
        "new Worker(new URL('./worker.js', import.meta.url)).onmessage = (e) => add(e.data);",
        `const ws = new WebSocket('ws://127.0.0.1:${port}/ws');`,
        "ws.onopen = () => add('socket open');",
        "ws.onerror = () => add('socket failed');",
        "export class Probe extends Node3D {}",
        "",
      ].join("\n"),
    );
    try {
      for (const host of ["127.0.0.1", "::1"]) {
        const server = await startServer({ root, host });
        try {
          const run = await runJob({ renderer: server.renderer, root }, { kind: "run", cwd: root, seconds: 0.2 } as Job);
          expect(run.text).toContain(" · 0.20 s (12 ticks) in ");
          const seen = await server.renderer.session(async (page, booted, ps) => {
            expect(booted.ok).toBe(true);
            await page.waitForFunction(() => (window as unknown as { results: string[] }).results.length === 3);
            return { results: await page.evaluate(() => (window as unknown as { results: string[] }).results.sort()), blocked: [...ps.blocked.keys()].sort() };
          });
          expect(seen.results).toEqual(["page failed", "socket failed", "worker failed"]);
          // a socket that does not connect prints a console error instead
          expect(seen.blocked).toEqual([`${url}/page`, `${url}/worker`]);
        } finally {
          await server.close();
        }
      }
      expect(hits).toEqual([]);
    } finally {
      other.close();
    }
  });

  it("an async hook silenced on its line gets no line in run or check, for the classes that extend its class too", async () => {
    const g = await open(path.join(FIXTURES, "habits", "async_hooks"));
    try {
      const file = path.join(g.root, "scripts", "hooks.js");
      writeFileSync(file, readFileSync(file, "utf8").replace("  async process() {}", "  async process() {} // habit-ok: async-hook") + "\nexport class Runner extends Walker {}\n");
      const scene = path.join(g.root, "scenes", "main.scene.js");
      writeFileSync(scene, readFileSync(scene, "utf8").replace("{ Shooter, Walker }", "{ Runner, Shooter, Walker }").replace("  node(Shooter,", "  node(Runner, { name: 'Runner' }),\n  node(Shooter,"));
      for (const j of [{ kind: "run", seconds: 0.5 }, { kind: "check" }] as JobInput[]) {
        const r = await g.job(j);
        // Walker's site is silenced, and Runner gets its process from Walker; Shooter's stays, with the runtime warning on it
        expect(r.text).not.toContain("Walker.process is async");
        expect(r.text).not.toContain("Runner.process is async");
        expect(r.text).not.toContain("scripts/hooks.js:5:");
        expect(r.text).toContain("\n  warning  scripts/hooks.js:10:3  async-hook: ");
      }
    } finally {
      await g.close();
    }
  });

  it("the habits block: ten lines in run, errors first, and all of them in check", async () => {
    const [run, check] = await texts(path.join(FIXTURES, "lint", "rules"), { kind: "run", seconds: 0.2 }, { kind: "check" });
    const short = block(run, "habits:");
    expect(short).toHaveLength(11);
    expect(short.slice(0, 3).every((l) => l.startsWith("  error  "))).toBe(true);
    expect(short[3]).toMatch(/^ {2}warning {2}scripts\/animation-loop\.js:\d+:\d+ {2}animation-loop: the engine runs the loop\./);
    expect(short).toContain("  warning  xhr: +2 more like this in scripts/cap.js");
    const all = block(check, "habits:");
    // the run adds its no-camera warning to what check lists
    expect(short[10]).toBe(`  … ${all.length + 1 - 10} more: draum check lists all`);
    expect(all.slice(0, 10)).toEqual(short.slice(0, 10));
    expect(all[all.length - 1]).toMatch(/^ {2}info {2}scripts\/module-state\.js:\d+:\d+ {2}module-state: /);
    expect(check).toMatch(/\n\n3 errors in the files; fix these and check again$/);
  });
});

describe("check", () => {
  it("chest-run and port_probe2 repeat; a game that reads crypto numbers does not, and the line names the field", async () => {
    const [chest] = await texts(CHEST_RUN, { kind: "check" });
    expect(chest).toContain("\nrepeatable: yes (120 ticks, run in one go and in 7-tick steps with draws and pauses between)\n");
    expect(chest).toMatch(/\nok$/);
    const [port] = await texts(path.join(FIXTURES, "habits", "port_probe2"), { kind: "check" });
    expect(port).toContain("\nrepeatable: yes (");
    const [crypto] = await texts(path.join(FIXTURES, "crypto_repeat"), { kind: "check" });
    expect(crypto).toMatch(/\nrepeatable: no: at tick \d+ \S*Probe\S*\.cryptoRoll is \d+ in one go and \d+ in steps\. Something reads real time, real random numbers or input that is not recorded; the habits above name likely causes\n/);
    expect(crypto).toContain("crypto-random: crypto numbers differ on every run.");
  });
});

describe("build", () => {
  it("prints the size of the JS by package and of the game's other files", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "draum-build-"));
    cpSync(CHEST_RUN, root, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) && !f.endsWith(`${path.sep}dist`) });
    const r = await buildGame(root, path.join(root, "dist"));
    expect(r.ok).toBe(true);
    // other only when it comes to a hundredth of a MB
    const m = r.text.match(/\ndist: (\d+\.\d\d) MB of JS \(rapier (\d+\.\d\d), three (\d+\.\d\d), draum (\d+\.\d\d), skap (\d+\.\d\d), game (\d+\.\d\d)(?:, other (\d+\.\d\d))?\) and (\d+\.\d\d) MB of game files$/);
    expect(m).not.toBeNull();
    const [total, rapier, three, draum, skap, game] = m!.slice(1, 7).map(Number);
    const other = Number(m![7] ?? 0);
    // the total is the size of the files the build wrote, split by package
    const assets = path.join(root, "dist", "assets");
    const bytes = readdirSync(assets).reduce((n, f) => n + statSync(path.join(assets, f)).size, 0);
    expect(total.toFixed(2)).toBe((bytes / 1e6).toFixed(2));
    expect(Math.abs(total - (rapier + three + draum + skap + game + other))).toBeLessThan(0.04);
    expect(rapier).toBeGreaterThan(three);
    expect(three).toBeGreaterThan(draum);
    expect(game).toBeGreaterThan(0);
    expect(skap).toBeGreaterThan(0);
  });

  it("refuses a game with habit errors in its scripts and lists them; a playtest's do not stop it", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "draum-build-"));
    cpSync(path.join(FIXTURES, "lint", "rules"), root, { recursive: true });
    const r = await buildGame(root, path.join(root, "dist"));
    expect(r.ok).toBe(false);
    const lines = r.text.split("\n");
    // playtests/playtest-await.test.js has one too: the bundle has no playtests
    expect(lines[0]).toBe("build: 2 habit errors; fix them or add // habit-ok: <rule> on the line");
    expect(lines.slice(1).map((l) => l.replace(/:\d+:\d+ .*/, ""))).toEqual(["  scripts/busy-wait.js", "  scripts/string-timer.js"]);
    expect(lines[1]).toMatch(/^ {2}scripts\/busy-wait\.js:\d+:\d+ {2}busy-wait: this loop waits on the clock/);
    // silenced on its line, a habit stops nothing
    for (const f of ["scripts/busy-wait.js", "scripts/string-timer.js"]) {
      const p = path.join(root, f);
      const n = Number(lines.find((l) => l.startsWith(`  ${f}:`))!.split(":")[1]);
      const text = readFileSync(p, "utf8").split("\n");
      const rule = lines.find((l) => l.startsWith(`  ${f}:`))!.split("  ")[2].split(":")[0];
      text[n - 1] += ` // habit-ok: ${rule}`;
      writeFileSync(p, text.join("\n"));
    }
    const again = await buildGame(root, path.join(root, "dist")).then(
      (x) => x.text,
      (e: Error) => e.message,
    );
    expect(again).not.toContain("habit error");
    expect(again).not.toContain("playtest-await");
  });
});
