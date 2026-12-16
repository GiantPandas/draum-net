import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkGame, explainLoadError, parseFile } from "../src/node/check.ts";
import { HABIT_RULES, lintHabits } from "../src/node/habits.ts";
import { PKG_ROOT } from "../src/node/paths.ts";

/**
 * The habit lint (src/node/habits.ts) through checkGame, the named-import check and explainLoadError. Fixtures are in
 * test/fixtures/lint: `rules` has one file per rule (a site it finds, a near miss and a habit-ok site), `imports` has
 * imports between game files, and h06_renderer … h16_shader are the probe games of the habit notes.
 */

const LINT = path.join(PKG_ROOT, "test", "fixtures", "lint");
const fixture = (name: string) => path.join(LINT, name);

function game(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "draum-lint-"));
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), text);
  }
  return dir;
}

const HEADER = "export const game = { format: 1, name: 'T', main: 'scenes/main.scene.js' };\n";
/** The habits of a game as `file:line:col rule`, or `file rule: message` for a line without a place. */
const sites = (root: string) => checkGame(root).habits.map((h) => (h.line ? `${h.file}:${h.line}:${h.column} ${h.rule}` : `${h.file} ${h.rule}: ${h.message}`));

// The messages as the design fixes them, word for word.
const RULES: [file: string, rule: string, level: string, line: number, column: number, message: string][] = [
  ["scripts/busy-wait.js", "busy-wait", "error", 9, 5, "this loop waits on the clock, but game time moves only between ticks, so it never ends. Wait with this.after(seconds, fn), setTimeout or a Timer node"],
  ["scripts/string-timer.js", "string-timer", "error", 5, 5, "setTimeout with a string of code is not supported. Pass a function"],
  ["playtests/playtest-await.test.js", "playtest-await", "error", 5, 3, "t.wait(...) returns a promise: without await the test goes on before the ticks run. Write await t.wait(...)"],
  [
    "scripts/second-renderer.js",
    "second-renderer",
    "warning",
    6,
    21,
    "the engine already draws the tree on its own canvas; a second renderer is missing from see and playtest shots and draws over the game in the studio. Put objects in a node with this.add(object)",
  ],
  ["scripts/animation-loop.js", "animation-loop", "warning", 6, 5, "the engine runs the loop. Move the per-frame code into process(dt)"],
  ["scripts/own-scene.js", "own-scene", "warning", 6, 19, "the tree has one scene (this.tree.scene) and draws only that. Add objects to a node with this.add(object)"],
  ["scripts/append-canvas.js", "append-canvas", "warning", 6, 5, "a canvas added to the page is not in see or playtest shots. Draw with nodes, or use ui.html for 2D"],
  [
    "scripts/raw-image.js",
    "raw-image",
    "warning",
    6,
    5,
    "an <img> loads on real time, so the tick it arrives on changes from run to run. Use await new THREE.TextureLoader().loadAsync(url), or set img.src and then await img.decode()",
  ],
  ["scripts/xhr.js", "xhr", "warning", 5, 17, "XMLHttpRequest loads on real time and is not tracked. Use fetch(url)"],
  ["scripts/dynamic-import.js", "dynamic-import", "warning", 8, 37, "a module imported during the run arrives on real time. Import it at the top of the file"],
  ["scripts/worker.js", "worker", "warning", 2, 1, "a worker answers on real time, so its result lands on a different tick in each run. Use plain .glb files or skap assets"],
  ["scripts/websocket.js", "websocket", "warning", 5, 19, "messages arrive on real time and are not recorded, so runs that use them do not replay. Fine for live multiplayer; keep the game's rules testable without it"],
  ["scripts/remote-url.js", "remote-url", "warning", 6, 26, "headless runs reach only the game folder, so this load fails in run, see, check and playtest. Copy the file into the game folder"],
  ["scripts/gamepad.js", "gamepad", "warning", 5, 18, "raw gamepads are not recorded, so playtests and replays see no pad. Bind pad buttons and sticks to actions in game.js (pad:a, pad:lx+) and read Input"],
  ["scripts/crypto-random.js", "crypto-random", "warning", 7, 15, "crypto numbers differ on every run. Use Math.random() or this.tree.random, which are seeded"],
  ["scripts/indexeddb.js", "indexeddb", "warning", 5, 17, "IndexedDB keeps data between runs and tests, so runs stop repeating. Use localStorage, which each run and test starts empty"],
  ["scripts/touch-listener.js", "touch-listener", "warning", 5, 5, "touch events are not recorded. Listen to pointerdown, pointermove and pointerup, which are"],
  [
    "scripts/pointer-innerwidth.js",
    "pointer-innerwidth",
    "warning",
    6,
    20,
    "the game view is scaled and centred in the window, so clientX / innerWidth is off by the margins in the studio. Use const r = this.tree.canvas.getBoundingClientRect(); x = (e.clientX - r.left) / r.width",
  ],
  ["scripts/async-hook.js", "async-hook", "warning", 9, 3, "ticks do not wait for it: code after its first await runs between ticks. Keep it synchronous and start loads in ready()"],
  ["ui.html", "ui-text-input", "warning", 2, 1, "typing into the HUD is not recorded, so replays and playtests cannot repeat it. Use actions for game input"],
  [
    "scripts/module-state.js",
    "module-state",
    "info",
    8,
    5,
    "module state lasts as long as the page: reloadCurrentScene, changeScene and t.start() keep it. Each run, playtest test and replay, and the studio's Restart, start a fresh page. Keep game state on a node or an autoload",
  ],
];

describe("habit rules", () => {
  const rules = checkGame(fixture("rules"));

  it("has a fixture for every rule", () => {
    // the rules whose message names the site's action, sound or field are tested in footguns-tooling.test.ts
    const named = ["unknown-action", "unknown-sound", "reserved-field"];
    expect(new Set(RULES.map((r) => r[1]))).toEqual(new Set(Object.keys(HABIT_RULES).filter((r) => !named.includes(r))));
  });

  it.each(RULES)("%s: %s fires on its site only, with its message", (file, rule, level, line, column, message) => {
    expect(rules.habits.filter((h) => h.file === file)).toEqual([{ rule, level, file, line, column, message }]);
  });

  it("puts the error-level habits in problems too, and nothing else", () => {
    expect(rules.problems).toEqual(rules.habits.filter((h) => h.level === "error"));
    expect(rules.problems.map((p) => p.file)).toEqual(["playtests/playtest-await.test.js", "scripts/busy-wait.js", "scripts/string-timer.js"]);
  });

  it("lists three sites of a rule in a file, then one line for the rest", () => {
    expect(sites(fixture("rules")).filter((s) => s.startsWith("scripts/cap.js"))).toEqual([
      "scripts/cap.js:6:14 xhr",
      "scripts/cap.js:7:14 xhr",
      "scripts/cap.js:8:14 xhr",
      "scripts/cap.js xhr: +2 more like this in scripts/cap.js",
    ]);
    expect(rules.habits.find((h) => h.file === "scripts/cap.js" && !h.line)).toEqual({ rule: "xhr", level: "warning", file: "scripts/cap.js", message: "+2 more like this in scripts/cap.js", count: 2 });
    expect(rules.habitSites.filter((h) => h.file === "scripts/cap.js").map((h) => h.line)).toEqual([6, 7, 8, 9, 10]);
  });

  it("puts every site of a capped error rule in problems, and none of its +N more line", () => {
    const loops = Array.from({ length: 5 }, () => "    while (performance.now() < this.end) {}");
    const root = game({ "game.js": HEADER, "scripts/w.js": ["export class W {", "  ready() {", ...loops, "  }", "}"].join("\n") });
    const r = checkGame(root);
    expect(r.problems.map((p) => `${p.file}:${p.line}:${p.column}`)).toEqual(["scripts/w.js:3:5", "scripts/w.js:4:5", "scripts/w.js:5:5", "scripts/w.js:6:5", "scripts/w.js:7:5"]);
    expect(sites(root)).toEqual(["scripts/w.js:3:5 busy-wait", "scripts/w.js:4:5 busy-wait", "scripts/w.js:5:5 busy-wait", "scripts/w.js busy-wait: +2 more like this in scripts/w.js"]);
    expect(r.habits.at(-1)!.count).toBe(2);
  });
});

describe("habits of the probe games and the examples", () => {
  it("h06_renderer: second-renderer, append-canvas, own-scene and animation-loop at probe.js 7, 9, 10 and 16", () => {
    const r = checkGame(fixture("h06_renderer"));
    expect(r.problems).toEqual([]);
    expect(sites(fixture("h06_renderer"))).toEqual(["scripts/probe.js:7:22 second-renderer", "scripts/probe.js:9:5 append-canvas", "scripts/probe.js:10:19 own-scene", "scripts/probe.js:16:5 animation-loop"]);
  });

  it("h12_cdn: the import error as before, and no remote-url", () => {
    const r = checkGame(fixture("h12_cdn"));
    expect(r.habits).toEqual([]);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatchObject({ level: "error", file: "scripts/probe.js", line: 2, column: 1 });
    expect(r.problems[0].message).toMatch(/^import "https:\/\/unpkg\.com\/three@0\.160\.0\/build\/three\.module\.js": a game can import draum/);
  });

  it("h13_examples, h15_bodypos and h16_shader: no habits", () => {
    for (const name of ["h13_examples", "h15_bodypos", "h16_shader"]) {
      const r = checkGame(fixture(name));
      expect({ name, problems: r.problems, habits: r.habits }).toEqual({ name, problems: [], habits: [] });
    }
  });

  it("chest-run, horde and the engine's own fixtures: no errors and no warnings", () => {
    const roots = [path.join(PKG_ROOT, "examples", "chest-run"), path.join(PKG_ROOT, "examples", "horde"), ...["engine", "shaders", "tools", "broken-assets"].map((f) => path.join(PKG_ROOT, "test", "fixtures", f))];
    for (const root of roots) {
      const r = checkGame(root);
      expect({ root, problems: r.problems, habits: r.habits.filter((h) => h.level !== "info") }).toEqual({ root, problems: [], habits: [] });
    }
  });
});

describe("what the rules read", () => {
  it("finds the other forms of each habit and leaves their near misses alone", () => {
    const root = game({
      "game.js": HEADER,
      "scripts/forms.js": [
        "import { KTX2Loader } from 'three/addons/Addons.js';", // 1
        "const load = () => import('three/addons/math/Capsule.js');", // 2
        "let nextId = 0;", // 3
        "function bump() { nextId++; }", // 4
        "export class Forms {", // 5
        "  id = nextId++;", // 6
        "  static first = nextId++;", // 7
        "  static async process() {}", // 8
        "  async physicsProcess() {}", // 9
        "  ready() {", // 10
        "    while (new Date() < this.until) {}", // 11
        "    for (; window.performance.now() < this.until; ) {}", // 12
        "    window.setTimeout('go()', 1);", // 13
        "    this.cv = document.createElement('canvas');", // 14
        "    document.body.append(this.cv);", // 15
        "    document.body.insertBefore(this.r.domElement, null);", // 16
        "    document.body.insertBefore(this.hud, this.r.domElement);", // 17
        "    const img = document.createElement('img');", // 18
        "    img.onload = () => {};", // 19
        "    this.w = new Worker('w.js');", // 20
        "    this.sw = new SharedWorker('w.js');", // 21
        "    this.es = new EventSource('/feed');", // 22
        "    fetch(`https://example.com/a.json`);", // 23
        "    this.u = new URL('https://example.com/b.png');", // 24
        "    this.v = new URL('data/b.png', location.href);", // 25
        "    img.src = 'http://example.com/c.png';", // 26
        "    this.p = navigator.getGamepads?.();", // 27
        "    this.c = window.crypto.getRandomValues(new Uint32Array(1));", // 28
        "    addEventListener('touchmove', () => {});", // 29
        "    this.ws = (e) => (e.clientY - 10) / innerHeight;", // 30
        "    bump();", // 31
        "    let nextId = 5; nextId++;", // 32
        "  }", // 33
        "}", // 34
      ].join("\n"),
      "scripts/x.asset.js": "import * as THREE from 'three';\nexport default function () { return new THREE.Scene(); }\n",
      "shaders/x.shader.js": "export const shader = { format: 1, kind: 'material', name: 'X' };\nexport default function () { return new XMLHttpRequest(); }\n",
      "scripts/m.mjs": "export const s = new WebSocket('wss://example.com');\n",
      "playtests/bot.js": "export async function hop(t) { t.wait(0.5); return new XMLHttpRequest(); }\n",
      "ui.html": [
        '<div contenteditable="false">score</div>',
        '<div contenteditable>notes</div>',
        "<input type=email>",
        '<input type="checkbox" id="mute">',
        "<!-- <input id=old> -->",
        '<input\n  id="name"\n  type="search">',
      ].join("\n"),
    });
    expect(sites(root)).toEqual([
      "playtests/bot.js:1:32 playtest-await",
      "scripts/forms.js:1:1 worker",
      "scripts/forms.js:2:20 dynamic-import",
      "scripts/forms.js:6:8 module-state",
      "scripts/forms.js:9:3 async-hook",
      "scripts/forms.js:11:5 busy-wait",
      "scripts/forms.js:12:5 busy-wait",
      "scripts/forms.js:13:5 string-timer",
      "scripts/forms.js:15:5 append-canvas",
      "scripts/forms.js:16:5 append-canvas",
      "scripts/forms.js:19:5 raw-image",
      "scripts/forms.js:20:14 worker",
      "scripts/forms.js:21:15 worker",
      "scripts/forms.js:22:15 websocket",
      "scripts/forms.js:23:5 remote-url",
      "scripts/forms.js:24:14 remote-url",
      "scripts/forms.js:26:5 remote-url",
      "scripts/forms.js:27:14 gamepad",
      "scripts/forms.js:28:14 crypto-random",
      "scripts/forms.js:29:5 touch-listener",
      "scripts/forms.js:30:22 pointer-innerwidth",
      "scripts/m.mjs:1:18 websocket",
      "ui.html:2:1 ui-text-input",
      "ui.html:3:1 ui-text-input",
      "ui.html:6:1 ui-text-input",
    ]);
  });

  it("finds an async hook written as a field, and leaves sync and static fields alone", () => {
    const root = game({
      "game.js": HEADER,
      "scripts/fields.js": [
        "import { Node3D } from 'draum';", // 1
        "export class Fields extends Node3D {", // 2
        "  process = async (dt) => { await null; };", // 3
        "  physicsProcess = async function () {};", // 4
        "  exitTree = () => {};", // 5
        "  static process = async () => {};", // 6
        "  ready = async () => {};", // 7
        "}", // 8
      ].join("\n"),
    });
    expect(sites(root)).toEqual(["scripts/fields.js:3:3 async-hook", "scripts/fields.js:4:3 async-hook"]);
  });

  it("silences a load that spans lines from the line above the statement", () => {
    const root = game({
      "game.js": HEADER,
      "scripts/load.js": [
        "export class Load {", // 1
        "  async ready() {", // 2
        "    // habit-ok: remote-url", // 3
        "    this.tex = await new THREE.TextureLoader().loadAsync(", // 4
        "      'https://example.com/grass.png',", // 5
        "    );", // 6
        "    this.img.src =", // 7
        "      'https://example.com/a.png';", // 8
        "  }", // 9
        "}", // 10
      ].join("\n"),
    });
    expect(sites(root)).toEqual(["scripts/load.js:7:5 remote-url"]);
  });

  it("playtest-await: flags a promise dropped through ?:, && and a comma list, kept in a variable no later line awaits, or passed on", () => {
    const root = game({
      "game.js": HEADER,
      "playtests/forms.test.js": [
        "import { test } from 'draum/test';", // 1
        "test('forms', async (t) => {", // 2
        "  const far = true;", // 3
        "  far ? t.wait(1) : t.wait(2);", // 4
        "  far && t.ticks(2);", // 5
        "  t.ticks(1), t.wait(1);", // 6
        "  const at = t.until((tree) => tree.time > 1);", // 7
        "  t.expect(t.until((tree) => tree.time > 1)).toBeLessThan(5);", // 8
        "  let p; p = t.shot('x');", // 9
        "  await (far ? t.wait(1) : t.ticks(2));", // 10
        "  await (far && t.wait(1));", // 11
        "  await Promise.all([t.wait(1), t.shot('y')]);", // 12
        "  await t.start().then(() => t.restart());", // 13
        "  const later = () => t.wait(1);", // 14
        "  const moved = t.until((tree) => tree.time > 2);", // 15
        "  let shot; shot = t.shot('z');", // 16
        "  const seen = t.until((tree) => tree.time > 3);", // 17
        "  t.expect(seen).toBe(true);", // 18
        "  const step = t.wait(1), again = step;", // 19
        "  await moved; await shot.then(() => {}); await again;", // 20
        "  return t.wait(far ? 1 : 2);", // 21
        "});", // 22
      ].join("\n"),
    });
    expect(sites(root).map((s) => s.replace("playtests/forms.test.js:", ""))).toEqual([
      "4:9 playtest-await",
      "4:21 playtest-await",
      "5:10 playtest-await",
      "playtests/forms.test.js playtest-await: +6 more like this in playtests/forms.test.js",
    ]);
    // a variable that a later line awaits, chains or hands on keeps its promise; one only passed to a call does not
    expect(checkGame(root).habitSites.map((h) => `${h.line}:${h.column}`)).toEqual(["4:9", "4:21", "5:10", "6:3", "6:15", "7:14", "8:12", "9:14", "17:16"]);
  });

  it("busy-wait: flags a loop only the clock can end, not one that an && part, a break or a return can end", () => {
    const root = game({
      "game.js": HEADER,
      "scripts/budget.js": [
        "export class Budget {", // 1
        "  process() {", // 2
        "    const t0 = performance.now();", // 3
        "    while (this.queue.length && performance.now() - t0 < 4) this.queue.shift();", // 4
        "    for (let i = 0; i < this.n && performance.now() < t0 + 4; i++) this.step(i);", // 5
        "    while (performance.now() - t0 < 4) { if (!this.queue.length) break; this.queue.shift(); }", // 6
        "    do { if (this.done()) return; } while (performance.now() - t0 < 4);", // 7
        "    while (performance.now() < t0 + 4 && Date.now() < this.until) {}", // 8
        "    while (this.ready || performance.now() < t0 + 4) {}", // 9
        "    while (performance.now() - t0 < 4) { for (const j of this.jobs) if (j.done) break; }", // 10
        "    while (performance.now() - t0 < 4) { switch (this.state) { case 1: break; } }", // 11
        "    while (performance.now() - t0 < 4) { this.jobs.forEach((j) => { if (j.done) return; }); }", // 12
        "  }", // 13
        "}", // 14
      ].join("\n"),
    });
    expect(checkGame(root).habitSites.map((h) => `${h.line}:${h.column} ${h.rule}`)).toEqual(["8:5 busy-wait", "9:5 busy-wait", "10:5 busy-wait", "11:5 busy-wait", "12:5 busy-wait"]);
  });

  it("append-canvas and raw-image: a canvas or an <img> made in an instance field", () => {
    const root = game({
      "game.js": HEADER,
      "scripts/hud.js": [
        "export class Hud {", // 1
        "  canvas = document.createElement('canvas');", // 2
        "  img = new Image();", // 3
        "  label = document.createElement('div');", // 4
        "  static icon = new Image();", // 5
        "  ready() {", // 6
        "    document.body.appendChild(this.canvas);", // 7
        "    this.img.onload = () => this.draw();", // 8
        "    document.body.appendChild(this.label);", // 9
        "    this.icon.onload = () => this.draw();", // 10
        "  }", // 11
        "}", // 12
      ].join("\n"),
    });
    expect(sites(root)).toEqual(["scripts/hud.js:7:5 append-canvas", "scripts/hud.js:8:5 raw-image"]);
  });

  it("caches each file by mtime and size, and gives copies", () => {
    const root = game({ "game.js": HEADER, "scripts/a.js": "export const r = new XMLHttpRequest();\n" });
    const first = lintHabits(root, ["scripts/a.js"], null);
    expect(first.map((h) => h.rule)).toEqual(["xhr"]);
    first[0].message = "changed";
    expect(lintHabits(root, ["scripts/a.js"], null)[0].message).toBe(HABIT_RULES.xhr.message);
    writeFileSync(path.join(root, "scripts/a.js"), "export const r = new XMLHttpRequest(); // habit-ok: xhr\n");
    const later = new Date(Date.now() + 5000);
    utimesSync(path.join(root, "scripts/a.js"), later, later);
    expect(lintHabits(root, ["scripts/a.js"], null)).toEqual([]);
  });
});

describe("imports between game files", () => {
  it("passes class, function, listed, default, export * and JSON imports, and errors on a name the file does not export", () => {
    expect(checkGame(fixture("imports")).problems).toEqual([
      { level: "error", file: "scripts/bad.js", line: 1, column: 10, message: '"Nope" is not exported by scripts/coin.js (it exports: Coin, spin, VALUE)' },
    ]);
  });

  it("errors on a re-export of a name the other file does not export, at the re-export", () => {
    const root = game({
      "game.js": HEADER,
      "scenes/main.scene.js": "import { node } from 'draum';\nimport { Coinn, Money } from '../scripts/index.js';\nexport default node('Node3D', {});\n",
      "scripts/index.js": "export { Coinn } from './coin.js';\nexport { Coin as Money } from './coin.js';\n",
      "scripts/coin.js": "export class Coin {}\n",
    });
    expect(checkGame(root).problems).toEqual([{ level: "error", file: "scripts/index.js", line: 1, column: 10, message: '"Coinn" is not exported by scripts/coin.js (it exports: Coin)' }]);
    expect(explainLoadError(root, "scenes/main.scene.js did not load: SyntaxError: The requested module './coin.js' does not provide an export named 'Coinn'")).toEqual({
      level: "error",
      file: "scripts/index.js",
      line: 1,
      column: 10,
      message: '"Coinn" is not exported by scripts/coin.js',
    });
  });

  it("a JSON import with `with { type: 'json' }` passes when the file exists", () => {
    const root = game({ "game.js": HEADER, "data/level.json": '{ "rows": 3 }\n', "scripts/a.js": "import level from '../data/level.json' with { type: 'json' };\nexport const rows = level.rows;\n" });
    expect(checkGame(root).problems).toEqual([]);
    const missing = game({ "game.js": HEADER, "scripts/a.js": "import level from '../data/nope.json' with { type: 'json' };\n" });
    expect(checkGame(missing).problems.map((p) => p.message)).toEqual(['import "../data/nope.json": no such file (data/nope.json)']);
  });

  it("errors on a named import from a JSON module, and on a default import through export *", () => {
    const root = game({
      "game.js": HEADER,
      "data/cfg.json": '{ "speed": 3 }\n',
      "scripts/coin.js": "export class Coin {}\nexport default Coin;\n",
      "scripts/all.js": "export * from './coin.js';\n",
      "scripts/own.js": "export * from './coin.js';\nexport { default } from './coin.js';\n",
      "scripts/a.js": [
        "import cfg, { speed } from '../data/cfg.json' with { type: 'json' };", // 1
        "import { default as same } from '../data/cfg.json' with { type: 'json' };", // 2
        "import Coin, { Coin as Named } from './all.js';", // 3
        "import Own, { Coin as Also } from './own.js';", // 4
        "export const parts = [cfg, speed, same, Coin, Named, Own, Also];", // 5
      ].join("\n"),
    });
    expect(checkGame(root).problems).toEqual([
      { level: "error", file: "scripts/a.js", line: 1, column: 15, message: '"speed" is not exported by data/cfg.json (it exports: default)' },
      { level: "error", file: "scripts/a.js", line: 3, column: 8, message: '"default" is not exported by scripts/all.js (export * passes on every name but default)' },
    ]);
  });

  it("parseFile records declarations, lists, re-exports, default and export *", () => {
    const { info } = parseFile(
      "export class A {}\nexport function f() {}\nexport const { b, c: [d] } = o;\nconst e = 1;\nexport { e as E };\nexport { g } from './g.js';\nexport * as ns from './ns.js';\nexport default A;\n",
    );
    expect([...info!.exports.keys()]).toEqual(["A", "f", "b", "d", "g", "ns", "default", "E"]);
    // a re-export takes its names from the other file, as an import does
    expect(info!.imports.map((i) => [i.spec, i.names.map((n) => `${n.name}@${n.line}:${n.column}`)])).toEqual([
      ["./g.js", ["g@6:10"]],
      ["./ns.js", []],
    ]);
    expect(parseFile("export { a as b, default } from './x.js';\n").info!.imports[0].names.map((n) => n.name)).toEqual(["a", "default"]);
    expect(info!.star).toBe(false);
    expect(parseFile("export * from './x.js';\n").info!.star).toBe(true);
    expect(parseFile("import a, { b as c, default as d } from './x.js';\nimport * as n from './y.js';\n").info!.imports.map((i) => i.names.map((n) => `${n.name}@${n.line}:${n.column}`))).toEqual([
      ["default@1:8", "b@1:13", "default@1:21"],
      [],
    ]);
  });
});

describe("explainLoadError", () => {
  const root = fixture("imports");

  it("finds the import of a name draum does not export, as V8 names the module or by its /lib URL", () => {
    const expected = { level: "error", file: "scripts/lib-nope.js", line: 1, column: 18, message: '"Nope" is not exported by draum' };
    expect(explainLoadError(root, "scenes/x.scene.js did not load: SyntaxError: The requested module 'draum' does not provide an export named 'Nope'")).toEqual(expected);
    expect(explainLoadError(root, "SyntaxError: The requested module '/lib/draum/draum.js' does not provide an export named 'Nope'")).toEqual(expected);
    expect(explainLoadError(root, "SyntaxError: The requested module 'http://127.0.0.1:4000/lib/three/examples/jsm/controls/OrbitControls.js' does not provide an export named 'Orbits'")).toEqual({
      level: "error",
      file: "scripts/lib-nope.js",
      line: 2,
      column: 25,
      message: '"Orbits" is not exported by three/addons/controls/OrbitControls.js',
    });
  });

  it("finds the import of a name a game file does not export, past a file whose same relative path has it", () => {
    const expected = { level: "error", file: "scripts/bad.js", line: 1, column: 10, message: '"Nope" is not exported by scripts/coin.js' };
    // levels/uses.js imports Nope from './coin.js' too, and levels/coin.js has it
    expect(explainLoadError(root, "SyntaxError: The requested module './coin.js' does not provide an export named 'Nope'")).toEqual(expected);
    expect(explainLoadError(root, "SyntaxError: The requested module '/g/3/scripts/coin.js' does not provide an export named 'Nope'")).toEqual(expected);
    expect(explainLoadError(root, "SyntaxError: The requested module 'http://localhost:4000/g/12/scripts/coin.js' does not provide an export named 'Nope'")).toEqual(expected);
  });

  it("gives null for other errors and for imports the game does not have", () => {
    expect(explainLoadError(root, "TypeError: x is not a function")).toBeNull();
    expect(explainLoadError(root, "SyntaxError: The requested module 'three' does not provide an export named 'Orbits'")).toBeNull();
  });
});
