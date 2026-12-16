import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Recording } from "../src/engine/page.ts";
import { checkGame } from "../src/node/check.ts";
import { NODE_TYPES } from "../src/node/habits.ts";
import { runJob, type Job, type JobResult } from "../src/node/jobs.ts";
import { PKG_ROOT } from "../src/node/paths.ts";
import { glArgs } from "../src/node/renderer.ts";
import { startServer, type Running } from "../src/node/server.ts";

/**
 * Wave 4, unit U9: tooling footguns (the HUD, data-action buttons, unknown actions, sounds and field names) and the
 * shader checks a plain run and `draum check` missed. The games are under test/fixtures/footguns/tooling-*.
 */

const FIXTURES = path.join(PKG_ROOT, "test", "fixtures", "footguns");
type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;

interface NodeState {
  path: string;
  fields?: Record<string, unknown>;
}
interface Summary {
  ticks: number;
  errors: unknown[];
  warnings: { t: number; text: string }[];
  nodes: NodeState[];
  ui: Record<string, string>;
  recording: Recording;
  /** the trace's events, a warning's rule and site with it */
  events: { kind: string; text?: string; rule?: string; at?: string }[];
}

/** A copy of a game folder with a server on it. */
async function open(dir: string) {
  const root = mkdtempSync(path.join(tmpdir(), "draum-footguns-"));
  cpSync(dir, root, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) });
  const server: Running = await startServer({ root });
  const job = (j: JobInput): Promise<JobResult> => runJob({ renderer: server.renderer, root }, { cwd: root, ...j } as Job);
  const summary = (r: JobResult): Summary => {
    const file = r.files!.find((f) => f.endsWith(".json"))!;
    const trace = JSON.parse(readFileSync(path.join(root, file), "utf8"));
    return { ...trace.summary, recording: trace.recording, events: trace.events };
  };
  const run = async (scene: string, seconds: number) => summary(await job({ kind: "run", scene, seconds }));
  /** Runs a recording headless, from a file, as `draum run --replay` does. */
  const replay = async (rec: Recording) => {
    const file = path.join(root, `replay-${Date.now()}.json`);
    writeFileSync(file, JSON.stringify(rec));
    return summary(await job({ kind: "run", replay: file }));
  };
  return { root, server, job, summary, run, replay };
}
type Game = Awaited<ReturnType<typeof open>>;

const fieldsOf = (s: { nodes: NodeState[] }, p: string) => s.nodes.find((n) => n.path === p)!.fields!;
const texts = (s: Summary) => s.warnings.map((w) => w.text);

describe("the HUD and input (tooling-hud)", () => {
  let g: Game;
  beforeAll(async () => {
    g = await open(path.join(FIXTURES, "tooling-hud"));
  });
  afterAll(async () => {
    await g?.server.close();
  });

  it("1: the HUD texts read every visible element with an id, containers too, and ui.style takes camelCase names", async () => {
    const s = await g.run("scenes/main.scene.js", 0.5);
    // a hidden element inside a shown one gives no text to it
    expect(s.ui).toEqual({ "#score": "Score 3", "#panel": "inner only", "#lives": "Lives 2", "#plain": "plain text", "#bar": "bar", "#thrust": "Thrust", "#brake": "Brake" });
    // 2: backgroundColor and border-top-width set the same style; a custom property as written
    expect(fieldsOf(s, "World/Probe").styles).toBe("rgb(255, 0, 0)|3px|2");
  });

  it("4: an action game.js does not define warns once in the trace, with the line that asked for it", async () => {
    const s = await g.run("scenes/main.scene.js", 1);
    // asked every tick: one warning; the names one call asks for in one
    const actions = "(actions: jump, left, right, thrust, brake)";
    expect(texts(s)).toEqual([`no action "jmup" in game.js input ${actions} at scripts/probe.js:34:24`, `no actions "up", "down" in game.js input ${actions} at scripts/probe.js:37:24`]);
    expect(s.events.filter((e) => e.kind === "warn").map(({ rule, at }) => ({ rule, at }))).toEqual([
      { rule: "unknown-action", at: "scripts/probe.js:34:24" },
      { rule: "unknown-action", at: "scripts/probe.js:37:24" },
    ]);
    expect(fieldsOf(s, "World/Probe").typo).toBe(0);
  });

  it("3: a scripted press on a data-action button holds its action until the last mouse button comes up", async () => {
    // a hold, a click, a second button while the first holds, a button whose pointerdown the game cancels, and a press
    // with the back button, which binds no action
    const r = await g.job({ kind: "playtest" });
    expect(r.text).toMatch(/\n5 passed$/);
    expect(r.ok).toBe(true);
  });

  /** A dev page of the game with a person's mouse: `act` moves it, then the page holds and gives its nodes and recording. */
  async function live(act: (mouse: Page["mouse"]) => Promise<void>) {
    const browser = await chromium.launch({ args: glArgs() });
    try {
      const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
      await page.goto(`${g.server.url}/play.html?mode=dev`);
      await page.waitForFunction(() => (window.draum?.status().tick ?? 0) > 10, null, { timeout: 30_000 });
      await act(page.mouse);
      await page.waitForTimeout(300);
      return await page.evaluate(() => {
        const a = window.draum!;
        a.setHold(true);
        return { nodes: a.summary().nodes as unknown as NodeState[], rec: a.recording() };
      });
    } finally {
      await browser.close();
    }
  }

  it("3: a data-action button held for 1 s in a dev page holds its action for its 60 ticks, and the replay ends the same", async () => {
    // the thrust button's centre: 100×60 px at 20 px from the bottom right of the 640×360 stage
    const l = await live(async (mouse) => {
      await mouse.move(570, 310);
      await mouse.down();
      await new Promise((r) => setTimeout(r, 1000));
      await mouse.up();
    });
    const probe = fieldsOf(l, "World/Probe");
    const thrust = l.rec.input.filter(([, name]) => name === "thrust");
    expect(thrust.map(([, , v]) => v)).toEqual([1, 0]);
    // held from the tick of the press to the tick before the release: about 60 ticks at 60 ticks/s
    expect(probe.thrustTicks).toBe(thrust[1][0] - thrust[0][0]);
    expect(probe.thrustTicks).toBeGreaterThanOrEqual(54);
    expect(probe.thrustTicks).toBeLessThanOrEqual(66);
    expect(probe).toMatchObject({ thrustPresses: 1, thrustReleases: 1 });

    const replayed = await g.replay(l.rec);
    expect(replayed.errors).toEqual([]);
    expect(replayed.nodes).toEqual(l.nodes);
  });

  it("3: a hold dragged off the button onto the canvas holds until the release, and the game's pointer events are the same in the replay", async () => {
    const l = await live(async (mouse) => {
      await mouse.move(570, 310);
      await mouse.down();
      await new Promise((r) => setTimeout(r, 200));
      await mouse.move(200, 150, { steps: 10 });
      await new Promise((r) => setTimeout(r, 200));
      await mouse.up();
    });
    const probe = fieldsOf(l, "World/Probe");
    // the engine takes no capture: the moves go to the canvas, and a release off the button is no click on it
    expect(probe).toMatchObject({ thrustPresses: 1, thrustReleases: 1, thrustClicks: 0 });
    expect(probe.canvasMoves).toBeGreaterThan(0);
    expect(probe.thrustTicks).toBeGreaterThanOrEqual(20);
    const replayed = await g.replay(l.rec);
    expect(replayed.errors).toEqual([]);
    expect(replayed.nodes).toEqual(l.nodes);
  });

  it("3: a data-action button whose pointerdown the game cancels presses nothing live, as in a playtest; the last of two buttons ends a hold", async () => {
    const l = await live(async (mouse) => {
      // brake's centre, at the bottom left
      await mouse.move(70, 310);
      await mouse.down();
      await new Promise((r) => setTimeout(r, 500));
      await mouse.up();
      // thrust held with the left button, the right one pressed and released on the way
      await mouse.move(570, 310);
      await mouse.down();
      await new Promise((r) => setTimeout(r, 500));
      await mouse.down({ button: "right" });
      await mouse.up({ button: "right" });
      await new Promise((r) => setTimeout(r, 500));
      await mouse.up();
    });
    const probe = fieldsOf(l, "World/Probe");
    expect(probe.brakeTicks).toBe(0);
    // about 60 ticks, as the playtest's 61
    expect(probe.thrustTicks).toBeGreaterThanOrEqual(54);
    expect(probe.thrustTicks).toBeLessThanOrEqual(70);
    expect(probe).toMatchObject({ thrustPresses: 1, thrustReleases: 1 });
  });
});

describe("the lint's unknown names and field names (tooling-lint)", () => {
  it("4, 5: unknown-action, unknown-sound and reserved-field, each at its line; hooks given as fields are no error", () => {
    const r = checkGame(path.join(FIXTURES, "tooling-lint"));
    const sites = r.habits.map((h) => `${h.file}:${h.line}:${h.column} ${h.rule} ${h.level}`).sort();
    expect(sites).toEqual([
      "scenes/main.scene.js:11:54 unknown-sound warning",
      "scenes/main.scene.js:13:80 reserved-field error",
      "scenes/main.scene.js:9:30 reserved-field error",
      "scenes/music.scene.js:5:85 unknown-sound warning",
      "scripts/base.js:7:3 reserved-field error",
      "scripts/coin.js:5:3 reserved-field error",
      "scripts/coin.js:7:3 reserved-field error",
      "scripts/coin.js:8:3 reserved-field error",
      "scripts/enemy.js:6:3 reserved-field error",
      "scripts/music.js:11:21 unknown-sound warning",
      "scripts/music.js:5:12 unknown-sound warning",
      "scripts/music.js:9:19 unknown-sound warning",
      "scripts/player.js:13:100 unknown-sound warning",
      "scripts/player.js:8:39 unknown-action warning",
      "scripts/player.js:9:35 unknown-action warning",
      "scripts/player.js:9:64 unknown-sound warning",
    ]);
    const message = (file: string, line: number, column: number) => r.habits.find((h) => h.file === file && h.line === line && h.column === column)!.message;
    expect(message("scripts/player.js", 8, 39)).toBe('no action "rigth" in game.js input (actions: jump, left, right)');
    expect(message("scripts/player.js", 9, 64)).toBe('no sound "jmup" in game.js sounds (sounds: jump, coin)');
    expect(message("scenes/main.scene.js", 11, 54)).toBe('no sound "theme" in game.js sounds (sounds: jump, coin)');
    expect(message("scripts/coin.js", 5, 3)).toBe(`Coin's field "id" is the Object3D id the engine and three.js use; rename it (coinId)`);
    expect(message("scripts/enemy.js", 6, 3)).toMatch(/^Enemy's field "children" is the Object3D children the engine and three\.js use; rename it/);
    // a built-in type has no field to rename
    expect(message("scenes/main.scene.js", 13, 80)).toBe(
      `MeshInstance3D takes no prop "castShadow": it is the Object3D castShadow the engine and three.js use. Leave it out, or use a prop of MeshInstance3D's`,
    );
    // an AudioStreamPlayer3D script's stream: a field, an assignment in a method (and in an arrow function there), a
    // prop of the script's node; an empty stream is no sound
    expect(message("scripts/music.js", 5, 12)).toBe('no sound "theme" in game.js sounds (sounds: jump, coin)');
    expect(message("scripts/music.js", 9, 19)).toBe('no sound "tehme" in game.js sounds (sounds: jump, coin)');
    expect(message("scenes/music.scene.js", 5, 85)).toBe('no sound "tehme2" in game.js sounds (sounds: jump, coin)');
    // scripts/spinner.js gives ready, physicsProcess, process and exitTree as fields: the tree calls those
    expect(r.habits.filter((h) => h.file === "scripts/spinner.js")).toEqual([]);
    // scripts/roller.js: classes that extend Random and SpatialGrid, which are no nodes, name fields as they like
    expect(r.habits.filter((h) => h.file === "scripts/roller.js")).toEqual([]);
    // the errors fail check
    expect(r.problems.filter((p) => p.level === "error")).toHaveLength(7);
  });

  it("5: the lint's node types are the node classes draum exports", async () => {
    const g = await open(path.join(FIXTURES, "tooling-lint"));
    const browser = await chromium.launch({ args: glArgs() });
    try {
      const page = await browser.newPage();
      await page.goto(`${g.server.url}/play.html?mode=headless`);
      // as text: the test's own transform would rewrite import()
      const exported = (await page.evaluate(`import("draum").then((m) =>
        Object.entries(m).filter(([, v]) => typeof v === "function" && (v === m.Node3D || v.prototype instanceof m.Node3D)).map(([k]) => k).sort())`)) as string[];
      expect([...NODE_TYPES].sort()).toEqual(exported);
    } finally {
      await browser.close();
      await g.server.close();
    }
  });
});

describe("shaders a plain run and check missed (tooling-shaders)", () => {
  let g: Game;
  beforeAll(async () => {
    g = await open(path.join(FIXTURES, "tooling-shaders"));
  });
  afterAll(async () => {
    await g?.server.close();
  });

  it("6: GLSL that does not compile warns in a run that draws no frame", async () => {
    const s = await g.run("scenes/main.scene.js", 1);
    expect(texts(s)).toEqual([
      "shader shaders/badglsl.shader.js is broken: the fragment GLSL does not compile: 'glowLevel' : undeclared identifier in `vec3 c = vec3(0.5) * glowLevel;` (shaders/badglsl.shader.js:15); it draws as the placeholder (draum check shaders/badglsl.shader.js shows why)",
    ]);
    expect(s.errors).toEqual([]);
  });

  it("6: a shader that compiles only with the game's lights, fog, instancing or skinning is fine in a plain run; fog: true without fog uniforms is broken", async () => {
    const lit = await g.run("scenes/lit.scene.js", 1);
    expect(texts(lit)).toEqual([]);
    expect(lit.errors).toEqual([]);
    const foggy = await g.run("scenes/foggy.scene.js", 1);
    expect(texts(foggy)).toEqual([
      "shader shaders/foggy.shader.js is broken: fog: true needs three's fog uniforms: make the uniforms with THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { … }]); drawing it threw TypeError: Cannot read properties of undefined (reading 'value') (shaders/foggy.shader.js:8); it draws as the placeholder (draum check shaders/foggy.shader.js shows why)",
    ]);
  });

  it("6: the off-screen draw compiles the program the frame draws with, so the frame compiles none of its own for those shaders", async () => {
    const browser = await chromium.launch({ args: glArgs() });
    try {
      const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
      await page.goto(`${g.server.url}/play.html?mode=headless`);
      expect(await page.evaluate(() => window.draumReady)).toEqual({ ok: true, problems: [] });
      const r = await page.evaluate(async () => {
        const api = window.draum!;
        const programs = () => api.engine.renderer!.info.programs!.map((p) => p.cacheKey);
        await api.start({ scene: "scenes/lit.scene.js", input: [] });
        await api.advanceTo(0.5);
        // the scene's meshes all draw with its four shaders: what three compiled before any frame
        const run = programs();
        await api.render(1);
        const placeholders: string[] = [];
        for (const node of ["Lamp", "Misty", "Row", "Stick"]) {
          api.engine.tree!.find(node)!.traverse((o: unknown) => {
            const m = o as { isMesh?: boolean; material: { customProgramCacheKey(): string } | { customProgramCacheKey(): string }[] };
            if (m.isMesh && [m.material].flat().some((x) => x.customProgramCacheKey() === "draum:broken-shader")) placeholders.push(node);
          });
        }
        return { run, frame: programs(), placeholders };
      });
      expect(r.placeholders).toEqual([]);
      expect(r.run).toHaveLength(4);
      // the extended materials' programs, keyed by their file: on the crowd's instanced part and the stick's skinned one
      for (const file of ["shaders/instphase.shader.js", "shaders/skinwave.shader.js"]) expect(r.run.some((k) => k.includes(`draum:${file}#`))).toBe(true);
      expect(r.frame).toEqual(r.run);
    } finally {
      await browser.close();
    }
  });

  it("6: drawing a new build off screen leaves the game's random numbers as they are", async () => {
    // one node first uses a shader that builds at tick 30 (drawn off screen), the other one that never builds
    const good = fieldsOf(await g.run("scenes/rng-good.scene.js", 1), "World/Rng");
    const broken = fieldsOf(await g.run("scenes/rng-broken.scene.js", 1), "World/Rng");
    expect(good.later).not.toBe(0);
    expect({ first: good.first, later: good.later }).toEqual({ first: broken.first, later: broken.later });
  });

  it("6: Math.random in onBeforeCompile draws from the frame's stream in the off-screen draw, so two see runs draw the same image", async () => {
    const shot = async (out: string) => {
      const r = await g.job({ kind: "see", scene: "scenes/speck.scene.js", at: [0.5], out });
      expect(r.ok).toBe(true);
      return readFileSync(path.join(g.root, out));
    };
    expect((await shot("speck-1.png")).equals(await shot("speck-2.png"))).toBe(true);
  });

  it("7: a shader of the wrong kind for its node is a broken use, in check and in the run, at the node's line", async () => {
    const s = await g.run("scenes/kinds.scene.js", 0.5);
    expect(texts(s)).toEqual([
      "scenes/kinds.scene.js:5:3 Floor uses shaders/scanlines.shader.js, a 'screen' shader; a MeshInstance3D needs a 'material' shader (it is a pass over the frame: use it with node(ScreenEffect, { shader })); it draws as the placeholder",
      "scenes/kinds.scene.js:6:3 Tint uses shaders/flat.shader.js, a 'material' shader; a ScreenEffect needs a 'screen' shader (it makes a material: give it to a mesh (shader, or an Asset's materials)); it draws as the placeholder",
      "scenes/kinds.scene.js:7:3 Crate uses shaders/scanlines.shader.js, a 'screen' shader; an Asset needs a 'material' shader (it is a pass over the frame: use it with node(ScreenEffect, { shader })); it draws as the placeholder",
    ]);
    const check = await g.job({ kind: "check", shader: "shaders/scanlines.shader.js" });
    expect(check.ok).toBe(false);
    expect(check.text).toContain("\nstatus: broken\n");
    expect(check.text).toContain("\n  - error: scenes/kinds.scene.js:5:3 Floor uses shaders/scanlines.shader.js, a 'screen' shader; a MeshInstance3D needs a 'material' shader");
    expect(check.text).toContain("\n  - error: scenes/kinds.scene.js:7:3 Crate uses shaders/scanlines.shader.js, a 'screen' shader; an Asset needs a 'material' shader");
  });

  it("8: a bare uniform and an undefined one break the shader, with the uniform's line; a null texture is fine", async () => {
    const s = await g.run("scenes/uniforms.scene.js", 0.5);
    const w = texts(s);
    expect(w).toContain(
      'shader shaders/bare.shader.js is broken: uniform "uSpeed" is a bare number; write uSpeed: { value: p.speed } (and 1 more: uTime) (shaders/bare.shader.js:10); it draws as the placeholder (draum check shaders/bare.shader.js shows why)',
    );
    expect(w).toContain(
      'shader shaders/misspelt.shader.js is broken: uniform "uSpeed" has value undefined (params: speed, color; misspelt?) (shaders/misspelt.shader.js:11); it draws as the placeholder (draum check shaders/misspelt.shader.js shows why)',
    );
    // and what only drawing showed: lights: true with no light uniforms, an update() that throws
    expect(w.some((t) => t.startsWith("shader shaders/unlit.shader.js is broken: lights: true needs three's light uniforms"))).toBe(true);
    expect(w.some((t) => t.startsWith("shader shaders/pulse.shader.js is broken: update() threw"))).toBe(true);
    expect(w.some((t) => t.includes("nulltex"))).toBe(false);
    // assigned in onBeforeCompile: the advice is an assignment too, without the semicolon
    expect(w).toContain(
      'shader shaders/extbare.shader.js is broken: uniform "uSpeed" is a bare number; write uSpeed = { value: p.speed } (shaders/extbare.shader.js:10); it draws as the placeholder (draum check shaders/extbare.shader.js shows why)',
    );

    const bare = await g.job({ kind: "check", shader: "shaders/bare.shader.js" });
    expect(bare.ok).toBe(false);
    expect(bare.text).toContain('\n  - error: shaders/bare.shader.js:10: uniform "uSpeed" is a bare number; write uSpeed: { value: p.speed }');
    const nulltex = await g.job({ kind: "check", shader: "shaders/nulltex.shader.js" });
    expect(nulltex.text).toContain("\nstatus: ok\n");
  });

  it("9: check reads the node() calls of scripts that name a shader, and names each by its file:line", async () => {
    const r = await g.job({ kind: "check", shader: "shaders/bullet.shader.js" });
    expect(r.text).toContain("\nused by:\n  scripts/gun.js:4:23 Bullet (MeshInstance3D)");
    expect(r.text).toContain('scripts/gun.js:4:23 Bullet (MeshInstance3D) gives it "colour", which is not a param of the shader (its params: color)');
    // a class the script does not export, made as the built-in type it extends
    expect(r.text).toContain('\n  scripts/turret.js:8:19 Shell (Shell: MeshInstance3D)  params {"colr":"#ff0000"}\n');
    expect(r.text).toContain('\n  - warning: scripts/turret.js:8:19 Shell (Shell: MeshInstance3D) gives it "colr", which is not a param of the shader (its params: color)');
    // the flash made in a method: a material shader on a ScreenEffect
    expect(r.text).toContain("\n  - error: scripts/gun.js:9:19 Flash uses shaders/bullet.shader.js, a 'material' shader; a ScreenEffect needs a 'screen' shader");
    expect(r.ok).toBe(false);
  });

  it("9: a script whose import throws (scripts/legacy.js, which no scene imports) is left out of the uses, and check reports the rest", async () => {
    const r = await g.job({ kind: "check", shader: "shaders/flat.shader.js" });
    expect(r.text).toContain("\nused by:\n  scenes/kinds.scene.js:6:3 Tint (ScreenEffect)\n  scenes/main.scene.js:9:3 Fine (MeshInstance3D)\n  scripts/rng.js:5:14 Spawned (MeshInstance3D)");
    expect(r.text).not.toContain("legacy");
    const all = await g.job({ kind: "check" });
    expect(all.text).toContain("\n  broken shaders/flat.shader.js  material \"Flat\"  used in scenes/kinds.scene.js, scenes/main.scene.js, scripts/rng.js\n");
    expect(all.text).toMatch(/\nnot ok: \d+ broken shaders$/);
  });
});

describe("scripts that load as they are imported (tooling-loads)", () => {
  it("9: check reads the shader uses of a script whose module awaits a fetch or a timer, and leaves out one that never loads", async () => {
    const g = await open(path.join(FIXTURES, "tooling-loads"));
    try {
      // after the run, with the game not ticking: the scripts no scene imported load as the engine
      const all = await g.job({ kind: "check" });
      expect(all.text).toContain("\n  ok     shaders/flat.shader.js  material \"Flat\"  used in scenes/main.scene.js, scripts/later.js, scripts/wave.js\n");
      expect(all.ok).toBe(true);
      const one = await g.job({ kind: "check", shader: "shaders/flat.shader.js" });
      expect(one.text).toContain("\n  scripts/later.js:8:28 MeshInstance3D (Spark: MeshInstance3D)  params {\"color\":\"#0000ff\"}\n  scripts/wave.js:9:56 MeshInstance3D (Shard: MeshInstance3D)  params {\"color\":\"#00ff00\"}\n");
      expect(one.text).not.toContain("stuck");
    } finally {
      await g.server.close();
    }
  });
});

describe("the examples stay clean", () => {
  for (const [game, passed, warns] of [
    ["chest-run", 9, []],
    ["horde", 5, ["  warn   assets/bolt.asset.js", "         warning: the base is at y = -11.0 cm: an asset stands on y = 0, its pivot"]],
  ] as const) {
    it(`${game}: check has no warnings, a run none either, and its playtests pass`, async () => {
      const g = await open(path.join(PKG_ROOT, "examples", game));
      try {
        const check = await g.job({ kind: "check", seconds: 2 });
        expect(check.ok).toBe(true);
        expect(check.text).toMatch(/no errors, 0 warnings\nrepeatable: yes \([^)]*\)\n\nok$/);
        // no shader, lint or field warning (horde's bolt asset sits below y = 0 on master too)
        expect(check.text.split("\n").filter((l) => /^\s+(warn |warning:|error)/.test(l))).toEqual(warns);
        const run = g.summary(await g.job({ kind: "run", seconds: 3 }));
        expect(run.warnings).toEqual([]);
        expect(run.errors).toEqual([]);
        const pt = await g.job({ kind: "playtest" });
        expect(pt.text).toMatch(new RegExp(`\\n${passed} passed$`));
        expect(pt.ok).toBe(true);
      } finally {
        await g.server.close();
      }
    });
  }
});
