import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runJob, type Job } from "../src/node/jobs.ts";
import { PKG_ROOT } from "../src/node/paths.ts";
import { startServer, type Running } from "../src/node/server.ts";

/**
 * The reports an agent reads: playtest logs, failures and recordings, frame timing, every scene made by check, skap's
 * asset status, and the tree and inspect commands. The fixture is test/fixtures/tools.
 */

let root: string;
let server: Running;
type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;
const job = (j: JobInput) => runJob({ renderer: server.renderer, root }, { cwd: root, ...j } as Job);

/** A fixture copied to a fresh folder, so the files the jobs write do not land in the repo. */
function copyFixture(name: string): string {
  if (!existsSync(path.join(PKG_ROOT, "dist", "lib", "page.js"))) throw new Error("build the engine first: npm run build");
  const dir = mkdtempSync(path.join(tmpdir(), `draum-${name}-`));
  cpSync(path.join(PKG_ROOT, "test", "fixtures", name), dir, { recursive: true });
  return dir;
}

beforeAll(async () => {
  root = copyFixture("tools");
  server = await startServer({ root });
});

afterAll(async () => {
  await server?.close();
});

type RunSummary = { nodes: { path: string; fields?: Record<string, unknown> }[] };
const leaver = (text: string) => (JSON.parse(text) as RunSummary).nodes.find((n) => n.path === "Walk/Leaver")!;

describe("check", () => {
  it("makes every scene once and gives each asset skap's status", async () => {
    const r = await job({ kind: "check", seconds: 0.5 });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/error {2}scenes\/bad\.scene\.js\n\s+scenes\/bad\.scene\.js:4:3 {2}MeshInstance3D has no property "bogus"/);
    expect(r.text).toMatch(/ok {5}scenes\/main\.scene\.js {2}\d+ nodes/);
    expect(r.text).toMatch(/ok {5}scenes\/box\.scene\.js {2}1 node\n/);
    expect(r.text).toMatch(/ok {5}scenes\/throws\.scene\.js {2}1 node\n/);
    expect(r.text).toMatch(/warn {3}assets\/sunk\.asset\.js\n\s+warning: the base is at y = -50\.0 cm/);
    expect(r.text).toContain("not ok: 2 scenes that cannot be made");
    expect(r.text).not.toContain("null");
  });

  it("a bad prop given to a sub-scene names the line that gave it, not the sub-scene's", async () => {
    const r = await job({ kind: "check", seconds: 0.5 });
    expect(r.text).toMatch(/error {2}scenes\/uses\.scene\.js\n\s+scenes\/uses\.scene\.js:7:3 {2}Node3D has no property "wrongProp"/);
    expect(r.text).not.toMatch(/box\.scene\.js:\d+.*wrongProp/);
  });
});

describe("check on broken assets", () => {
  let broken: Running;
  let dir: string;
  beforeAll(async () => {
    dir = copyFixture("broken-assets");
    broken = await startServer({ root: dir });
  });
  afterAll(async () => {
    await broken?.close();
  });

  it("gives each asset the status and first error skap check gives it", async () => {
    const r = await runJob({ renderer: broken.renderer, root: dir }, { kind: "check", cwd: dir, seconds: 0.5 });
    expect(r.ok).toBe(false);
    expect(r.text).toContain("assets (skap check):");
    expect(r.text).toMatch(/\n {2}ok {5}assets\/good\.asset\.js\n/);
    // build() throws: the line it threw on
    expect(r.text).toMatch(/\n {2}broken assets\/throws\.asset\.js\n\s+error: assets\/throws\.asset\.js:4:\d+: no wood left\n/);
    expect(r.text).toMatch(/\n {2}broken assets\/missing\.asset\.js\n\s+error: assets\/missing\.asset\.js: cannot find missing\.asset\.js\n/);
    // the game loads it, skap does not: an asset keeps to its own folder
    expect(r.text).toMatch(/\n {2}broken assets\/outside\.asset\.js\n\s+error: assets\/outside\.asset\.js: "\.\.\/lib\/shared\.js" is outside the asset's folder\n/);
    expect(r.text).toContain("not ok: 3 broken assets");
  });
});

describe("run and see", () => {
  it("a scene that cannot be made says so in the header, with the error's line", async () => {
    const r = await job({ kind: "run", seconds: 0.5, scene: "scenes/bad.scene.js" });
    expect(r.text.split("\n")[0]).toMatch(/^Tools fixture · scenes\/bad\.scene\.js \(not made: see the errors\) · seed 3/);
    expect(r.text).toContain('scenes/bad.scene.js:4:3: MeshInstance3D has no property "bogus"');
    expect(r.text).not.toContain("null");
  });

  it("shows class instances in script fields by their class, with a size for collections of them", async () => {
    const r = await job({ kind: "run", seconds: 0.5 });
    expect(r.text).toContain('route=Route seen={"start":0} tags=["walker","player"] byName=Map(1) stops=Array(3) steps=(1, 2, 3)');
  });

  it("a plain run says it drew no frames; --frames draws and times every one", async () => {
    const plain = await job({ kind: "run", seconds: 0.5 });
    expect(plain.text).toContain("render: this run drew no frames");
    const drawn = await job({ kind: "run", seconds: 0.5, frames: true });
    expect(drawn.text).toMatch(/frames: 29 drawn at 320×180, [\d.]+ ms \(prepareRender [\d.]+, render CPU [\d.]+, GPU wait [\d.]+\) per frame; slowest frame [\d.]+ ms at [\d.]+ s; first frame [\d.]+ ms \(compiling shaders, not counted\); \d+ draw calls and \d+ triangles a frame/);
    expect(drawn.text).not.toContain("drew no frames");
  });

  it("drawing every frame plays the same game as not drawing", async () => {
    // the scene has no lights, so the first frame makes the default ones: three objects that take random numbers
    const plain = await job({ kind: "run", seconds: 1, scene: "scenes/walk.scene.js", json: true });
    const drawn = await job({ kind: "run", seconds: 1, scene: "scenes/walk.scene.js", json: true, frames: true });
    expect(leaver(plain.text).fields!.luck).toBeGreaterThan(10);
    expect(leaver(drawn.text)).toEqual(leaver(plain.text));
  });

  it("trace values keep what objects of a class hold; the report's fields name the class", async () => {
    const r = await job({ kind: "run", seconds: 0.2, scene: "scenes/walk.scene.js", trace: ["Leaver.waves", "Leaver.state"] });
    expect(r.text).toContain('[{"n":1,"hp":10},{"n":2,"hp":20}]  {"current":{"n":3,"hp":30},"left":2}');
    const s = await job({ kind: "run", seconds: 0.2, scene: "scenes/walk.scene.js", json: true });
    expect(leaver(s.text).fields).toMatchObject({ waves: { class: "Array", size: 2 }, state: { current: { class: "Wave" }, left: 2 } });
  });

  it("see reports draw calls and the cost of a frame", async () => {
    const r = await job({ kind: "see", at: [0.5], out: "shots/see.png" });
    expect(r.ok).toBe(true);
    expect(r.text).toMatch(/render: \d+ draw calls, \d+ triangles; frame cost at 320×180: [\d.]+ ms \(prepareRender [\d.]+, render CPU [\d.]+, GPU wait [\d.]+\)/);
  });
});

describe("playtest", () => {
  it("prints each test's log, the nodes when until gives up, and a recording to replay", async () => {
    const r = await job({ kind: "playtest", files: ["playtests/tools.test.js"] });
    expect(r.ok).toBe(false);
    const [logs, failed, starts] = r.text.split(/\n {2}[✓✗] /).slice(1);
    // print in ready(), t.log, console.log and console.warn, in order, with the game time
    expect(logs).toMatch(/log \(5\):\n\s+0\.00 s {2}walker ready at 0\n\s+0\.00 s {2}walker at \(0, 1, 0\)\n\s+0\.00 s {2}from the console 7\n\s+0\.50 s {2}warning: a warning\n\s+0\.50 s {2}the walker is Walker/);
    expect(failed).toContain("not true within 1 s (at 1.00 s)");
    expect(failed).toMatch(/at playtests\/tools\.test\.js:14\n\s+nodes at 1\.00 s:\n\s+Main\/Walker {2}Walker: CharacterBody3D {2}at \(4, /);
    const file = ".draum/traces/test-tools-a-walker-that-never-turns-back-does-not-come-home.json";
    expect(failed).toContain(`replay: ${file} (draum see --replay ${file} --at <seconds> shows any moment)`);
    expect(starts).toMatch(/^two starts add up {2}\(game time 1\.50 s over 2 starts/);
    expect(starts).toContain("t.start(): scenes/main.scene.js, seed 3");
    expect(r.text).toMatch(/\n2 passed, 1 failed$/);

    const saved = JSON.parse(readFileSync(path.join(root, file), "utf8"));
    expect(saved).toMatchObject({ test: "a walker that never turns back does not come home", ok: false, time: 1, starts: 1 });
    expect(saved.recording).toMatchObject({ format: 1, scene: "scenes/main.scene.js", seed: 3, ticks: 60, input: [[0, "key:KeyD", 1], [0, "right", 1]] });
    expect(saved.state.nodes.map((n: { path: string }) => n.path)).toContain("Main/Walker");

    const seen = await job({ kind: "see", replay: file, at: [0.5], out: "shots/replay.png" });
    expect(seen.ok).toBe(true);
    // a test's trace runs the test again, to the moment asked for
    expect(seen.text).toContain(`input: the test "a walker that never turns back does not come home" of playtests/tools.test.js run again from ${file}, to 0.50 s of its start`);
  });

  it("a recording starts in the scene the test started, also after a scene change", async () => {
    const r = await job({ kind: "playtest", files: ["playtests/walk.test.js"] });
    const file = ".draum/traces/test-walk-walk-to-level-two-then-fail.json";
    expect(r.text).toContain(`expected "scenes/two.scene.js" to be "scenes/walk.scene.js"`);
    expect(r.text).toContain(`replay: ${file}`);
    expect(JSON.parse(readFileSync(path.join(root, file), "utf8")).recording).toMatchObject({ scene: "scenes/walk.scene.js", ticks: 60 });
    const early = await job({ kind: "see", replay: file, at: [0.2], out: "shots/early.png" });
    expect(early.text.split("\n")[0]).toBe("Tools fixture · scenes/walk.scene.js · seed 3");
    const end = await job({ kind: "see", replay: file, out: "shots/end.png" });
    expect(end.text.split("\n")[0]).toBe("Tools fixture · scenes/two.scene.js · seed 3");
  });

  it("a test that takes a shot replays to the state the test saw", async () => {
    const r = await job({ kind: "playtest", files: ["playtests/walk.test.js"], grep: "shot" });
    expect(r.ok).toBe(true);
    expect(r.text).toMatch(/shot: \.draum\/shots\/walk-mid-.*\.png/);
    const luck = Number(r.text.match(/0\.50 s {2}luck ([\d.]+)/)![1]);
    const replay = await job({ kind: "run", replay: ".draum/traces/test-walk-a-shot-does-not-change-the-game.json", json: true });
    expect(leaver(replay.text).fields!.luck).toBe(luck);
  });

  it("what the game threw in an earlier start fails the test", async () => {
    const r = await job({ kind: "playtest", files: ["playtests/starts.test.js"] });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/✗ what the game threw in an earlier start fails the test {2}\(game time 1\.00 s over 3 starts/);
    expect(r.text).toContain("the game threw: the thrower threw (Thrower, in physicsProcess) in start 2 of 3, at 0.10 s");
  });

  it("trace files do not overwrite each other: the file's folder is in the name, and a hash when names still meet", async () => {
    const r = await job({ kind: "playtest", files: ["playtests/names"] });
    expect(r.text).toContain("replay: .draum/traces/test-names-a-x-walks-right.json");
    const traces = path.join(root, ".draum", "traces");
    const read = (f: string) => JSON.parse(readFileSync(path.join(traces, f), "utf8")) as { file: string; test: string; ok: boolean };
    expect(read("test-names-a-x-walks-right.json")).toMatchObject({ file: "playtests/names/a/x.test.js", test: "walks right", ok: false });
    expect(read("test-names-b-x-walks-right.json")).toMatchObject({ file: "playtests/names/b/x.test.js", test: "Walks right!", ok: true });
    expect(read("test-names-a-x-jump.json").test).toBe("jump!");
    const hashed = readdirSync(traces).filter((f) => /^test-names-a-x-jump-[0-9a-f]{6}\.json$/.test(f));
    expect(hashed).toHaveLength(1);
    expect(read(hashed[0]).test).toBe("Jump?");
    // two tests of one file with one name
    const twins = readdirSync(traces).filter((f) => /^test-names-b-x-walks-right(-[0-9a-f]{6})?\.json$/.test(f));
    expect(twins).toHaveLength(2);
    expect(twins.map((f) => JSON.parse(readFileSync(path.join(traces, f), "utf8")).recording.input[1][1]).sort()).toEqual(["left", "right"]);
  });
});

describe("tree and inspect", () => {
  it("tree lists the nodes with the line of the node() that made each", async () => {
    const r = await job({ kind: "tree", at: 1, input: { hold: [{ action: "right", from: 0 }] } });
    expect(r.ok).toBe(true);
    expect(r.text).toContain("Tools fixture · scenes/main.scene.js · seed 3 · at 1.00 s (60 ticks)");
    expect(r.text).toContain("\nname  type  local position  file:line:col of the node() that made it\nMain  Node3D  scenes/main.scene.js:5:16\n");
    // the unnamed shapes go by their type, numbered because there are two
    expect(r.text).toContain("\n    CollisionShape3D#1  scenes/main.scene.js:7:5\n");
    expect(r.text).toMatch(/\n {2}Walker {2}Walker: CharacterBody3D {2}\(4, [\d.]+, 0\) {2}scenes\/main\.scene\.js:10:3\n {4}CollisionShape3D#2 {2}scenes\/main\.scene\.js:10:58\n {4}Marker {2}Node3D {2}made in code\n/);
    expect(r.text).toContain("  Crate  Asset  (3, 0, -2)  assets/sunk.asset.js  scenes/main.scene.js:11:3\n");
    expect(r.text).toMatch(/\n9 nodes in the tree; Name#n is the n-th node that goes by a name several share \(draum inspect Name#n\)\ncamera: Camera3D Cam \(Main\/Cam\)$/);
  });

  it("inspect reaches unnamed nodes by type, and any of several by the Name#n tree shows", async () => {
    const byPath = await job({ kind: "inspect", node: "Walker/CollisionShape3D" });
    expect(byPath.ok).toBe(true);
    expect(byPath.text).toContain("\nMain/Walker/CollisionShape3D  CollisionShape3D\nmade at: scenes/main.scene.js:10:58\n");
    const fromRoot = await job({ kind: "inspect", node: "/Main/Walker/CollisionShape3D" });
    expect(fromRoot.text).toContain("\nMain/Walker/CollisionShape3D  CollisionShape3D\n");
    const first = await job({ kind: "inspect", node: "CollisionShape3D" });
    expect(first.text).toContain('\nMain/Ground/CollisionShape3D  CollisionShape3D\n"CollisionShape3D" matches 2 nodes; this is CollisionShape3D#1 (CollisionShape3D#1, CollisionShape3D#2; draum tree lists them)\n');
    const second = await job({ kind: "inspect", node: "CollisionShape3D#2" });
    expect(second.text).toContain("\nMain/Walker/CollisionShape3D  CollisionShape3D\n");
    // #n is the tree's number, also after a path
    const pathAndNumber = await job({ kind: "inspect", node: "Walker/CollisionShape3D#2" });
    expect(pathAndNumber.text).toContain("\nMain/Walker/CollisionShape3D  CollisionShape3D\n");
    const wrongNumber = await job({ kind: "inspect", node: "Walker/CollisionShape3D#1" });
    expect(wrongNumber.ok).toBe(false);
    expect(wrongNumber.text).toContain('no node "Walker/CollisionShape3D#1" at 0.00 s: "Walker/CollisionShape3D" matches 1 node (CollisionShape3D#2; the #n is the one tree shows)');
    const past = await job({ kind: "inspect", node: "CollisionShape3D#3" });
    expect(past.ok).toBe(false);
    expect(past.text).toContain('no node "CollisionShape3D#3" at 0.00 s: "CollisionShape3D" matches 2 nodes (CollisionShape3D#1, CollisionShape3D#2;');
    const notAtRoot = await job({ kind: "inspect", node: "/Walker" });
    expect(notAtRoot.ok).toBe(false);
  });

  it("inspect prints one node: where it was made, its props, script fields, signals and children", async () => {
    const r = await job({ kind: "inspect", node: "Walker", at: 0.5 });
    expect(r.ok).toBe(true);
    expect(r.text).toContain("Main/Walker  Walker: CharacterBody3D\nmade at: scenes/main.scene.js:10:3\nposition ");
    expect(r.text).not.toContain("placed by");
    expect(r.text).toMatch(/props \(CharacterBody3D\):\n(.*\n)*\s+velocity \(0, 0, 0\)\n/);
    expect(r.text).not.toMatch(/\n\s+processMode /);
    // objects of a class by their class; Maps and Sets of plain values as their values
    expect(r.text).toMatch(/script fields \(Walker\):\n\s+speed 4\n\s+route Route\n\s+seen \{"start":0\}\n\s+tags \["walker","player"\]\n\s+byName Map\(1\)\n\s+stops Array\(3\)\n\s+steps \(1, 2, 3\)\n/);
    // the shape is reached by the ref this line gives
    expect(r.text).toContain("children: CollisionShape3D#2, Marker (Node3D)");
    const missing = await job({ kind: "inspect", node: "Nobody" });
    expect(missing.ok).toBe(false);
    expect(missing.text).toMatch(/no node "Nobody" at 0\.00 s \(a name, a path like Level\/Player .*; names: .*CollisionShape3D, .*Walker/);
  });

  it("inspect names the calls that placed a sub-scene", async () => {
    const r = await job({ kind: "inspect", node: "B1", scene: "scenes/places.scene.js" });
    expect(r.ok).toBe(true);
    expect(r.text).toContain("\nPlaces/B1  Node3D\nmade at: scenes/box.scene.js:3:16\nplaced by: scenes/places.scene.js:5:3 (the node() calls that placed its scene, outermost first; their props win)\nposition (1, 0, 0)");
  });
});
