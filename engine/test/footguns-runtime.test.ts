import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runJob, type Job, type JobResult } from "../src/node/jobs.ts";
import { PKG_ROOT } from "../src/node/paths.ts";
import { glArgs } from "../src/node/renderer.ts";
import { startServer } from "../src/node/server.ts";

/**
 * Runtime footguns, on copies of test/fixtures/footguns/runtime-game: props copied per instance, fields that take
 * effect while the game runs, script fields named like the engine's, Camera3D `current`, arrays and { x, y, z } for
 * vectors, the default material, tiled maps, sound that follows the camera and the node, misspelt sound names, and a
 * reload of a scene changed to as an object.
 */

type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;
type Api = NonNullable<Window["draum"]>;
type Vec = [number, number, number];

interface Summary {
  prints: { t: number; text: string }[];
  warnings: { t: number; text: string }[];
  errors: { message: string; at?: string; count: number; during?: string; node?: string }[];
  sounds: Record<string, number>;
  scenes: { t: number; text: string }[];
}
interface TraceEvent {
  kind: string;
  text?: string;
  rule?: string;
  at?: string;
  name?: string;
}

const FIXTURE = path.join(PKG_ROOT, "test", "fixtures", "footguns", "runtime-game");

let browser: Browser;
/** A page with no game, to read PNG pixels in. */
let plain: Page;

beforeAll(async () => {
  if (!existsSync(path.join(PKG_ROOT, "dist", "lib", "page.js"))) throw new Error("build the engine first: npm run build");
  browser = await chromium.launch({ args: [...glArgs(), "--autoplay-policy=no-user-gesture-required"] });
  plain = await browser.newPage();
});

afterAll(async () => {
  await browser?.close();
});

/** A copy of the fixture game (changed by `edit` first) with a server on it, its jobs, and game pages of its own. */
async function open(edit?: (root: string) => void) {
  const root = mkdtempSync(path.join(tmpdir(), "draum-runtime-"));
  cpSync(FIXTURE, root, { recursive: true });
  edit?.(root);
  const server = await startServer({ root });
  const pages: Page[] = [];
  const job = (j: JobInput): Promise<JobResult> => runJob({ renderer: server.renderer, root }, { cwd: root, ...j } as Job);
  const file = (r: JobResult, ext: string) => path.join(root, r.files!.find((f) => f.endsWith(ext))!);
  /** The PNG a see job wrote. */
  const png = (r: JobResult) => readFileSync(file(r, ".png"));
  /** A run's summary and trace events. */
  const run = async (j: JobInput): Promise<{ s: Summary; events: TraceEvent[]; r: JobResult }> => {
    const r = await job(j);
    const t = JSON.parse(readFileSync(file(r, ".json"), "utf8"));
    return { s: t.summary, events: t.events, r };
  };
  /** The game page: headless (stepped from here) or dev (plays in real time). */
  const page = async (mode: "headless" | "dev" = "headless") => {
    const p = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    pages.push(p);
    await p.goto(`${server.url}/play.html?mode=${mode}`);
    expect(await p.evaluate(() => window.draumReady)).toMatchObject({ ok: true });
    return p;
  };
  const close = async () => {
    for (const p of pages) await p.close();
    await server.close();
  };
  return { root, job, png, run, page, close };
}

/** Runs fn in the game page with `window.draum` as `a`. */
function inPage<T, A = undefined>(p: Page, fn: (a: Api, arg: A) => T | Promise<T>, arg?: A): Promise<T> {
  return p.evaluate(([src, x]) => new Function("a", "x", `return (${src})(a, x)`)(window.draum!, x), [fn.toString(), arg] as const) as Promise<T>;
}

const texts = (s: Summary) => s.prints.map((p) => p.text);

/** The 1-based line of the first line of a fixture file that has `text`, and the column where it starts. */
function lineOf(file: string, text: string): string {
  const lines = readFileSync(path.join(FIXTURE, file), "utf8").split("\n");
  const i = lines.findIndex((l) => l.includes(text));
  if (i < 0) throw new Error(`${file} has no ${text}`);
  return `${file}:${i + 1}:${lines[i].indexOf(text) + 1}`;
}

/** The share of pixels where two PNG frames differ by more than `tol` (0–255) in some channel. */
function differ(a: Buffer, b: Buffer, tol = 24): Promise<number> {
  return plain.evaluate(
    async ([x, y, t]) => {
      const pixels = async (b64: string) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = new OffscreenCanvas(bmp.width, bmp.height);
        const g = c.getContext("2d")!;
        g.drawImage(bmp, 0, 0);
        return g.getImageData(0, 0, bmp.width, bmp.height).data;
      };
      const [p, q] = [await pixels(x), await pixels(y)];
      let changed = 0;
      for (let i = 0; i < p.length; i += 4) {
        if (Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2])) > t) changed++;
      }
      return changed / (p.length / 4);
    },
    [a.toString("base64"), b.toString("base64"), tol] as const,
  );
}

/**
 * Reads a region of a PNG frame (fractions of its width and height: x0, y0, x1, y1): its mean colour, and how often
 * the brightness jumps by more than 40 between neighbouring pixels along its rows (per pixel).
 */
function region(png: Buffer, box: [number, number, number, number]): Promise<{ mean: Vec; jumps: number }> {
  return plain.evaluate(
    async ([b64, [x0, y0, x1, y1]]) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext("2d")!;
      g.drawImage(bmp, 0, 0);
      const [ax, ay, bx, by] = [Math.round(x0 * bmp.width), Math.round(y0 * bmp.height), Math.round(x1 * bmp.width), Math.round(y1 * bmp.height)];
      const d = g.getImageData(ax, ay, bx - ax, by - ay).data;
      const w = bx - ax;
      const sum = [0, 0, 0];
      let jumps = 0;
      let prev = -1;
      for (let i = 0; i < d.length; i += 4) {
        for (let k = 0; k < 3; k++) sum[k] += d[i + k];
        const l = (d[i] + d[i + 1] + d[i + 2]) / 3;
        if ((i / 4) % w !== 0 && Math.abs(l - prev) > 40) jumps++;
        prev = l;
      }
      const n = d.length / 4;
      return { mean: sum.map((s) => s / n) as [number, number, number], jumps: jumps / n };
    },
    [png.toString("base64"), box] as const,
  );
}

/** A region of a PNG frame (fractions of its width and height) as a PNG of its own. */
async function crop(png: Buffer, [x0, y0, x1, y1]: [number, number, number, number]): Promise<Buffer> {
  const b64 = await plain.evaluate(
    async ([src, box]) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${src}`)).blob());
      const [ax, ay, bx, by] = [Math.round(box[0] * bmp.width), Math.round(box[1] * bmp.height), Math.round(box[2] * bmp.width), Math.round(box[3] * bmp.height)];
      const c = new OffscreenCanvas(bx - ax, by - ay);
      c.getContext("2d")!.drawImage(bmp, -ax, -ay);
      const bytes = new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
      let s = "";
      for (const b of bytes) s += String.fromCharCode(b);
      return btoa(s);
    },
    [png.toString("base64"), [x0, y0, x1, y1]] as const,
  );
  return Buffer.from(b64, "base64");
}

describe("props copied for each instance (1)", () => {
  it("two instances each get their own waypoints and route, and a reload starts from the scene's; what a script passes to instantiate() and frozen constants stay as they are", async () => {
    const g = await open();
    try {
      const { s } = await g.run({ kind: "run", seconds: 1 });
      expect(s.errors).toEqual([]);
      const once = [
        "W1 waypoints 3 stops 2",
        "W2 waypoints 3 stops 2",
        "kit same true true true true true copied true true true true",
        // W3's route is the spawner's own object; its waypoints come from the scene, copied
        "W3 waypoints 3 stops 1",
        "spawned route shared true stops 1",
      ];
      expect(texts(s)).toEqual([...once, ...once]);
      expect(s.scenes.length).toBe(2);
    } finally {
      await g.close();
    }
  });
});

describe("fields that take effect while the game runs (2)", () => {
  it("RigidBody3D and CollisionShape3D fields: playtests/live.test.js", async () => {
    const g = await open();
    try {
      const r = await g.job({ kind: "playtest", files: ["playtests/live.test.js"] });
      expect(r.text).toContain("10 passed");
      expect(r.ok, r.text).toBe(true);
    } finally {
      await g.close();
    }
  });

  it("Asset src, params and shadows: playtests/assets.test.js", async () => {
    const g = await open();
    try {
      const r = await g.job({ kind: "playtest", files: ["playtests/assets.test.js"] });
      expect(r.text).toContain("4 passed");
      expect(r.ok, r.text).toBe(true);
    } finally {
      await g.close();
    }
  });

  it("a box size as a Vector3, null with fit, or { x, y, z } compares by value: no collider is made again until it changes, and a bad one is reported once at its shape", async () => {
    const g = await open();
    try {
      const { s } = await g.run({ kind: "run", seconds: 3.5, scene: "scenes/sizes.scene.js" });
      expect(texts(s)).toEqual([
        "pad top 1.50",
        "pad top 2.50",
        "pad top 3.50",
        "kept floor true slab true",
        "sleeping true true",
        "pad colliders 0 top none",
        "odd falling true colliders 1 ball falling true",
      ]);
      const must = "size must be [x, y, z], { x, y, z } or a THREE.Vector3";
      expect(s.errors.map((e) => [e.message, e.node, e.during, e.count])).toEqual([
        [`${lineOf("scenes/sizes.scene.js", "node(CollisionShape3D, { name: 'BadShape'")}: CollisionShape3D "BadShape" of Odd: ${must}, got "big"`, "Sizes/Odd/BadShape", "making its collision shape", 1],
        [`${lineOf("scenes/sizes.scene.js", "node(CollisionShape3D, { name: 'PadShape'")}: CollisionShape3D "PadShape" of Pad: ${must}, got [2, 1]`, "Sizes/Pad/PadShape", "making its collision shape", 1],
      ]);
    } finally {
      await g.close();
    }
  });

  it("an asset a script names loads as a tracked load: a replay of the run draws the same, and so does a second start in the same page", async () => {
    const g = await open((root) =>
      writeFileSync(
        path.join(root, "scripts", "swap.js"),
        "import { Node3D } from 'draum';\nexport class Swap extends Node3D {\n  ready() { this.after(0.5, () => { this.$('../Prop').src = 'assets/three.asset.js'; }); }\n  process() { const p = this.$('../Prop'); let n = 0; p.model?.traverse((o) => { if (o.isMesh) n++; }); if (n !== this.n) { this.n = n; this.tree.print(`meshes ${n} at tick ${this.tree.tick}`); } }\n  n = 0;\n}\n",
      ),
    );
    try {
      writeFileSync(
        path.join(g.root, "scenes", "swap.scene.js"),
        "import { node } from 'draum';\nimport assets from './assets.scene.js';\nimport { Swap } from '../scripts/swap.js';\nexport default node(assets, {}, [node(Swap, { name: 'Swap' })]);\n",
      );
      const first = await g.run({ kind: "run", seconds: 1, scene: "scenes/swap.scene.js" });
      expect(first.s.errors).toEqual([]);
      // set at 0.5 s (tick 30), seen at the next tick, which starts the load, and built at the boundary after it
      expect(texts(first.s)).toEqual(["meshes 1 at tick 0", "meshes 3 at tick 32"]);
      const again = await g.run({ kind: "run", replay: first.r.files![0] });
      expect(texts(again.s)).toEqual(texts(first.s));
      // the second start finds the asset loaded by the first: it still swaps at tick 32, as its replay in a new page
      // does, and get() (what new Asset() builds from) still does not have it
      writeFileSync(
        path.join(g.root, "playtests", "swap.test.js"),
        [
          "import { test } from 'draum/test';",
          "test('two starts', async (t) => {",
          "  const seen = [];",
          "  for (let i = 0; i < 2; i++) {",
          "    await t.start('scenes/swap.scene.js');",
          "    await t.wait(1);",
          "    let got = 'gave it';",
          "    try { t.tree.host.assets.get('assets/three.asset.js'); } catch { got = 'threw'; }",
          "    seen.push([...t.tree.trace.events.filter((e) => e.kind === 'print').map((e) => e.text), `get ${got}`]);",
          "  }",
          "  t.expect(seen[0]).toEqual(['meshes 1 at tick 0', 'meshes 3 at tick 32', 'get threw']);",
          "  t.expect(seen[1]).toEqual(seen[0]);",
          "});",
          "",
        ].join("\n"),
      );
      const twice = await g.job({ kind: "playtest", files: ["playtests/swap.test.js"] });
      expect(twice.ok, twice.text).toBe(true);
      const replayed = await g.run({ kind: "run", replay: twice.files![0], seconds: 1 });
      expect(texts(replayed.s)).toEqual(texts(first.s));
    } finally {
      await g.close();
    }
  });
});

describe("script fields named like the engine's (3)", () => {
  const field = async (scene: string, name: string, cls: string, member: string, owner: string, file: string, text: string) => {
    const g = await open();
    try {
      const { s } = await g.run({ kind: "run", seconds: 0.2, scene });
      expect(s.errors.length).toBe(1);
      const at = lineOf(file, text);
      expect(s.errors[0].message).toBe(`${at}: ${cls}'s field "${name}" is the ${member} ${owner}; rename it (${cls[0].toLowerCase()}${cls.slice(1)}${name[0].toUpperCase()}${name.slice(1)})`);
    } finally {
      await g.close();
    }
  };

  it("a class field `id` (which three makes read-only) is an error at the field's line", () =>
    field("scenes/reserved_id.scene.js", "id", "Coin", "Object3D id", "the engine and three.js use", "scripts/reserved.js", "id = 5;"));

  it("a class field `type` is an error at the field's line", () =>
    field("scenes/reserved_type.scene.js", "type", "Gem", "Object3D type", "the engine and three.js use", "scripts/reserved.js", "type = 'gem';"));

  it("a class with a constructor of its own: `children` after it is an error at its line", () =>
    field("scenes/reserved_ctor.scene.js", "children", "Shard", "Object3D children", "the engine and three.js use", "scripts/reserved.js", "children = [];"));

  it("a class field `tree` is Node3D's", () => field("scenes/reserved_tree.scene.js", "tree", "Keeper", "Node3D tree", "the engine uses", "scripts/reserved.js", "tree = null;"));

  it("a props key named like a member is an error at the node() call; builtin props and a script's own fields are fine", async () => {
    const g = await open();
    try {
      // a built-in node takes only its props: the error lists them
      const bad = await g.run({ kind: "run", seconds: 0.2, scene: "scenes/reserved_prop.scene.js" });
      expect(bad.s.errors.length).toBe(1);
      const at = lineOf("scenes/reserved_prop.scene.js", "node(Node3D, { name: 'Holder'");
      expect(bad.s.errors[0].message).toBe(
        `${at}: Node3D's prop "userData" is the Object3D userData the engine and three.js use, not a prop it takes (every node's: name, position, rotation, scale, visible, groups, processMode)`,
      );
      // on a script the key would set a field of the script: rename it
      const script = await g.run({ kind: "run", seconds: 0.2, scene: "scenes/reserved_script_prop.scene.js" });
      expect(script.s.errors.map((e) => e.message)).toEqual([
        `${lineOf("scenes/reserved_script_prop.scene.js", "node(Ball, { name: 'Ball'")}: Ball's prop "userData" is the Object3D userData the engine and three.js use; rename it (ballUserData)`,
      ]);
      const fine = await g.run({ kind: "run", seconds: 0.5, scene: "scenes/reserved_fine.scene.js" });
      expect(fine.s.errors).toEqual([]);
      expect(texts(fine.s)).toEqual(["fine fine 5"]);
    } finally {
      await g.close();
    }
  });

  it("reservedFieldNames reads the members from three and the engine, without the builtin props", async () => {
    const { reservedFieldNames } = await import("../src/engine/reserved.ts");
    const { Node3D } = await import("../src/engine/node.ts");
    const { RigidBody3D } = await import("../src/engine/physics.ts");
    const { Camera3D } = await import("../src/engine/nodes.ts");
    const node = reservedFieldNames(Node3D);
    for (const k of ["id", "uuid", "type", "parent", "children", "up", "matrix", "matrixWorld", "layers", "userData", "castShadow", "add", "remove", "lookAt", "traverse", "tree", "addChild", "emit", "_signals"]) {
      expect(node.has(k), k).toBe(true);
    }
    // builtin props, and the hooks a script overrides
    for (const k of ["name", "position", "rotation", "scale", "visible", "groups", "processMode", "ready", "physicsProcess", "process", "exitTree", "constructor", "coinId"]) expect(node.has(k), k).toBe(false);
    const body = reservedFieldNames(RigidBody3D);
    for (const k of ["applyImpulse", "sleeping", "_rb", "_colliders", "id"]) expect(body.has(k), k).toBe(true);
    for (const k of ["mass", "gravityScale", "contactMonitor", "linearVelocity", "angularVelocity", "layer", "mask"]) expect(body.has(k), k).toBe(false);
    const cam = reservedFieldNames(Camera3D);
    expect(cam.has("makeCurrent")).toBe(true);
    expect(cam.has("current")).toBe(false);
    expect(cam.has("fov")).toBe(false);
  });

  it("hooks written as fields that hold functions run; position, rotation, scale and groups as class fields work as the props do, also as { x, y, z }", async () => {
    const g = await open();
    try {
      const { s } = await g.run({ kind: "run", seconds: 0.2, scene: "scenes/fields.scene.js" });
      expect(s.errors).toEqual([]);
      expect(texts(s)).toEqual([
        "arrow ready",
        "G in enemy true boss true enemies 1",
        "P at 0 2 0",
        "PX at 0 3 0 own vector true",
        "P2 at 1 1 1 groups extra",
        "PO at 1 2 3 rotation y 1 scale 2 2 2",
        // rotation [0, 1, 0] turns it, and rotation.y = 0.5 after that turns it too
        "T quaternion y 0.479 then 0.247 scale 2 2 2",
        "new in enemy true enemies 2",
        "arrow physicsProcess 3",
        "arrow process 3 dt 0.0167",
        "arrow exitTree",
      ]);
    } finally {
      await g.close();
    }
  });

  it("the class scanner finds the field after a regular expression, a postfix ++ or a block's end", async () => {
    const { scanClass } = await import("../src/engine/reserved.ts");
    const fields = (body: string) => scanClass(`class A extends Node3D {\n${body}\n}`).fields.map((f) => f.name);
    expect(fields("  pattern = /[a-z]+/g\n  type = 'a'")).toEqual(["pattern", "type"]);
    expect(fields("  x = i++ / 2\n  type = 'a'")).toEqual(["x", "type"]);
    expect(fields("  x = i--\n  type = 'a'")).toEqual(["x", "type"]);
    expect(fields("  x = a + +b / 2\n  y = (a) / 2 / arr[0]\n  type = 'a'")).toEqual(["x", "y", "type"]);
    expect(fields("  m() {\n    if (x) { y() }\n    /['\"]/.test(s)\n  }\n  type = 'a'")).toEqual(["type"]);
    expect(fields("  m() { if (x) { y() } /['\"]/.test(s) }\n  type = 'a'")).toEqual(["type"]);
  });
});

describe("Camera3D current (4)", () => {
  it("b.current = true switches the drawn camera at once; false hands back; a freed camera hands over", async () => {
    const g = await open();
    try {
      const scene = "scenes/cameras.scene.js";
      const { s } = await g.run({ kind: "run", seconds: 2, scene });
      expect(s.errors).toEqual([]);
      expect(texts(s)).toEqual([
        "start: a true true b false false",
        "b set: a false false b true true",
        "b cleared: a true true b false false",
        "a freed: b true",
      ]);
      const drawn = g.png(await g.job({ kind: "see", scene, at: [1.1] }));
      const fromB = g.png(await g.job({ kind: "see", scene, at: [1.1], camera: { position: [12, 3, 0], target: [15, 3, 0], fov: 70 } }));
      const fromA = g.png(await g.job({ kind: "see", scene, at: [1.1], camera: { position: [0, 3, 10], target: [0, 3, 0], fov: 70 } }));
      expect(await differ(drawn, fromB)).toBeLessThan(0.01);
      expect(await differ(drawn, fromA)).toBeGreaterThan(0.1);
      const before = g.png(await g.job({ kind: "see", scene, at: [0.9] }));
      expect(await differ(before, fromA)).toBeLessThan(0.01);
    } finally {
      await g.close();
    }
  });
});

describe("arrays and { x, y, z } where a vector goes (5)", () => {
  const expected = [
    "globalPosition: same",
    "lookAt: same",
    "camera lookAt: same",
    "applyCentralImpulse: same",
    "applyImpulse: same",
    "applyTorqueImpulse: same",
    "applyCentralForce: same",
    "applyTorque: same",
    "raycast: same",
    "overlapSphere: same",
    "playSound: same",
    "light target: same",
    "light direction: same",
    "linearVelocity: same",
    "angularVelocity: same",
    "velocity: same",
    "bad velocity: threw Wa.linearVelocity must be [x, y, z], { x, y, z } or a THREE.Vector3, got [0, 2]",
    "multimesh: same",
    "bad multimesh: threw MultiMesh3D.set: position must be [x, y, z], { x, y, z } or a THREE.Vector3, got [1, 2]",
    "targetPosition: same",
    "bad targetPosition: threw R1.targetPosition must be [x, y, z], { x, y, z } or a THREE.Vector3, got [0, -5]",
    "upDirection: same",
    "velocity field: same",
    "linearVelocity field: same",
  ];

  it("headless: each call gives what the Vector3 call gives", async () => {
    const g = await open();
    try {
      const { s } = await g.run({ kind: "run", seconds: 0.2, scene: "scenes/vectors.scene.js" });
      expect(s.errors).toEqual([]);
      expect(texts(s)).toEqual(expected);
      // at: null plays too
      expect(s.sounds).toEqual({ jump: 4 });
    } finally {
      await g.close();
    }
  });

  it("live: the same in a dev page, with audio on, and the three sounds play where at says", async () => {
    const g = await open();
    try {
      const p = await g.page("dev");
      await p.mouse.click(640, 360);
      // keeps every panner the audio makes
      await inPage(p, (a) => {
        const ctx = (a.engine.audio as unknown as { ctx: AudioContext }).ctx;
        const made: PannerNode[] = [];
        const make = ctx.createPanner.bind(ctx);
        ctx.createPanner = () => {
          const pan = make();
          made.push(pan);
          return pan;
        };
        (window as unknown as { panners: PannerNode[] }).panners = made;
      });
      await inPage(p, (a) => a.start({ scene: "scenes/vectors.scene.js" }));
      await p.waitForFunction((n) => window.draum!.engine.tree!.trace.events.filter((e) => e.kind === "print").length >= n, expected.length);
      const out = await inPage(p, (a) => ({
        prints: a.engine.tree!.trace.events.filter((e) => e.kind === "print").map((e) => e.text),
        errors: [...a.engine.tree!.trace.errors.values()].map((e) => e.message),
        audio: (a.engine.audio as unknown as { ctx: AudioContext }).ctx.state,
        panners: (window as unknown as { panners: PannerNode[] }).panners.map((q) => [q.positionX.value, q.positionY.value, q.positionZ.value]),
      }));
      expect(out.errors).toEqual([]);
      expect(out.audio).toBe("running");
      expect(out.prints).toEqual(expected);
      // [1, 2, 3], { x: 1, y: 2, z: 3 } and a Vector3; at: null makes none
      expect(out.panners).toEqual([
        [1, 2, 3],
        [1, 2, 3],
        [1, 2, 3],
      ]);
    } finally {
      await g.close();
    }
  });
});

describe("a MeshInstance3D with no material (6)", () => {
  it("reads its own material, the one it draws, and a colour change shows on that node only", async () => {
    const g = await open();
    try {
      const scene = "scenes/material.scene.js";
      const { s } = await g.run({ kind: "run", seconds: 1.2, scene });
      expect(s.errors).toEqual([]);
      expect(texts(s)).toEqual(["materials: true true drawn true own true"]);
      const before = g.png(await g.job({ kind: "see", scene, at: [0.9] }));
      const after = g.png(await g.job({ kind: "see", scene, at: [1.1] }));
      const left = [0, 0.2, 0.5, 0.8] as [number, number, number, number];
      const right = [0.5, 0.2, 1, 0.8] as [number, number, number, number];
      const [l0, l1, r0, r1] = [await region(before, left), await region(after, left), await region(before, right), await region(after, right)];
      // the left box goes red; the right one stays as it was
      expect(l1.mean[0] - l1.mean[1]).toBeGreaterThan(l0.mean[0] - l0.mean[1] + 20);
      expect(r1.mean).toEqual(r0.mean);
    } finally {
      await g.close();
    }
  });
});

describe("tiled maps (7)", () => {
  it("repeat tiles the ground's map, the crate with the same image is unchanged, and a change to the tiled map stays in its run", async () => {
    const g = await open();
    try {
      const tiled = g.png(await g.job({ kind: "see", at: [0.1], scene: "scenes/tiles.scene.js" }));
      const plainFrame = g.png(await g.job({ kind: "see", at: [0.1], scene: "scenes/tiles_plain.scene.js" }));
      // the near ground, below the crate
      const ground: [number, number, number, number] = [0, 0.85, 1, 1];
      const [t, s] = [await region(tiled, ground), await region(plainFrame, ground)];
      expect(t.jumps).toBeGreaterThan(s.jumps * 3);
      // the crate's front
      const crate: [number, number, number, number] = [0.47, 0.42, 0.53, 0.5];
      expect(await differ(await crop(tiled, crate), await crop(plainFrame, crate))).toBeLessThan(0.02);
      const p = await g.page();
      await inPage(p, async (a) => {
        await a.start({ scene: "scenes/tiles.scene.js", input: [] });
        await a.advanceTo(0.1);
      });
      const maps = await inPage(p, (a) => {
        const map = (n: string) => (a.engine.tree!.find(n) as unknown as { material: { map: { repeat: { x: number; y: number }; wrapS: number; wrapT: number; source: unknown } } }).material.map;
        const [gm, cm] = [map("Ground"), map("Crate")];
        return { ground: [gm.repeat.x, gm.repeat.y, gm.wrapS, gm.wrapT], crate: [cm.repeat.x, cm.repeat.y, cm.wrapS, cm.wrapT], sameImage: gm.source === cm.source, sameTexture: gm === cm };
      });
      // 1000: RepeatWrapping, 1001: ClampToEdgeWrapping
      expect(maps).toEqual({ ground: [20, 20, 1000, 1000], crate: [1, 1, 1001, 1001], sameImage: true, sameTexture: false });
      // a script's change to the tiled map stays in its run: the next start has the scene's, on the same image
      const next = await inPage(p, async (a) => {
        type Map = { offset: { x: number }; repeat: { x: number }; source: unknown };
        const map = () => (a.engine.tree!.find("Ground") as unknown as { material: { map: Map } }).material.map;
        const before = map();
        before.offset.x = 0.5;
        await a.start({ scene: "scenes/tiles.scene.js", input: [] });
        await a.advanceTo(0.1);
        const m = map();
        return { offset: m.offset.x, repeat: m.repeat.x, newTexture: m !== before, sameImage: m.source === before.source };
      });
      expect(next).toEqual({ offset: 0, repeat: 20, newTexture: true, sameImage: true });
    } finally {
      await g.close();
    }
  });

  it("a bad repeat is an error at the node() call, like the other keys", async () => {
    const g = await open((root) =>
      writeFileSync(
        path.join(root, "scenes", "tiles_bad.scene.js"),
        "import { node, Node3D, MeshInstance3D } from 'draum';\n\nexport default node(Node3D, { name: 'Main' }, [\n  node(MeshInstance3D, { mesh: { shape: 'plane', size: [40, 40] }, material: { map: 'textures/grass.png', repeat: [20] } }),\n  node(MeshInstance3D, { mesh: { shape: 'box' }, material: { repeat: [2, 2] } }),\n]);\n",
      ),
    );
    try {
      const p = await g.page();
      const info = await inPage(p, (a) => a.info().problems.filter((q: { message: string }) => q.message.includes("tiles_bad")));
      expect(info).toEqual([
        { level: "error", at: "scenes/tiles_bad.scene.js:4:3", message: "scenes/tiles_bad.scene.js did not load: MeshInstance3D.material.repeat must be [u, v], two numbers (how many times the map fits across and along), got [20]" },
      ]);
    } finally {
      await g.close();
    }
  });
});

describe("sound that follows the camera and the node (8)", () => {
  it("in a dev page with audio on, the listener is where the drawn camera is, and the panner follows the moving node", async () => {
    const g = await open();
    try {
      const p = await g.page("dev");
      await p.mouse.click(640, 360);
      await inPage(p, (a) => a.start({ scene: "scenes/audio.scene.js" }));
      await p.waitForFunction(() => (window.draum!.engine.tree?.time ?? 0) > 0.2);
      await inPage(p, (a) => (a.engine.tree!.find("Beeper") as unknown as { play(): void }).play());
      const read = () =>
        inPage(p, (a) => {
          const audio = a.engine.audio as unknown as { listener: { matrixWorld: { elements: number[] } }; ctx: AudioContext; _sounds: { pan: PannerNode }[] };
          const cam = a.engine.lastDrawCamera!;
          const beeper = a.engine.tree!.find("Beeper") as unknown as { globalPosition: { x: number; y: number; z: number } };
          const at = (m: { elements: number[] }) => [m.elements[12], m.elements[13], m.elements[14]].map((n) => Math.round(n * 1000) / 1000);
          const pan = audio._sounds[0]?.pan;
          const gp = beeper.globalPosition;
          return {
            state: audio.ctx.state,
            listener: at(audio.listener.matrixWorld),
            camera: at(cam.matrixWorld),
            pan: pan ? [pan.positionX.value, pan.positionY.value, pan.positionZ.value] : null,
            node: [gp.x, gp.y, gp.z],
            tick: a.engine.tree!.tick,
          };
        });
      await p.waitForFunction(() => window.draum!.engine.lastDrawCamera !== null);
      const first = await read();
      expect(first.state).toBe("running");
      expect(first.listener).toEqual(first.camera);
      expect(first.listener).toEqual([3, 2, 6]);
      await p.waitForTimeout(300);
      const later = await read();
      expect(later.tick).toBeGreaterThan(first.tick);
      expect(later.pan).not.toBeNull();
      expect(later.pan![0]).toBeGreaterThan(first.pan![0] + 0.2);
      // the panner is where the node was at the last frame: within a tick's move of where it is now
      expect(Math.abs(later.pan![0] - later.node[0])).toBeLessThan(0.1);
      expect(later.pan![1]).toBeCloseTo(1, 3);
    } finally {
      await g.close();
    }
  });
});

describe("misspelt sound names (9)", () => {
  it("are not counted as played, and warn once per name with where they were asked for", async () => {
    const g = await open();
    try {
      const { s, events } = await g.run({ kind: "run", seconds: 0.5, scene: "scenes/audio.scene.js" });
      expect(s.errors).toEqual([]);
      expect(s.sounds).toEqual({ coin: 1 });
      const warns = events.filter((e) => e.kind === "warn" && e.rule === "unknown-sound");
      const jmup = lineOf("scripts/audio.js", "playSound('jmup');").replace(/:\d+$/, "");
      const coni = lineOf("scenes/audio.scene.js", "node(AudioStreamPlayer3D, { name: 'Coni'");
      expect(warns.map((w) => [w.text, w.at])).toEqual([
        [`no sound "coni" in game.js sounds (sounds: jump, coin) at ${coni}`, coni],
        [expect.stringMatching(new RegExp(`^no sound "jmup" in game.js sounds \\(sounds: jump, coin\\) at ${jmup}:\\d+$`)), expect.stringMatching(new RegExp(`^${jmup}:\\d+$`))],
      ]);
    } finally {
      await g.close();
    }
  });
});

describe("reloading a scene changed to as an object (10)", () => {
  it("restarts it on death", async () => {
    const g = await open();
    try {
      const { s } = await g.run({ kind: "run", seconds: 1.2, scene: "scenes/menu.scene.js" });
      expect(s.errors).toEqual([]);
      expect(texts(s)).toEqual(["arena start 1", "arena start 2", "arena start 3"]);
    } finally {
      await g.close();
    }
  });

  it("a reload with no scene to reload is an error", async () => {
    const g = await open();
    try {
      const p = await g.page();
      const message = await inPage(p, async (a) => {
        await a.start({ scene: "scenes/reserved_id.scene.js", input: [] });
        try {
          a.engine.tree!.reloadCurrentScene();
          return "no error";
        } catch (e) {
          return (e as Error).message;
        }
      });
      expect(message).toBe("reloadCurrentScene: there is no scene to reload (the first scene did not start)");
    } finally {
      await g.close();
    }
  });
});
