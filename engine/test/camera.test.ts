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
 * Raw three.js cameras and lights: a frame draws from a THREE camera a script put in a node when there is no Camera3D
 * (not from a CubeCamera's or an asset's), the game's camera takes the view's aspect at each tick in every mode, raw
 * lights turn the default lights off (an asset's do not), the run warns once when it falls to the default camera, the
 * free and edit cameras start and clicks pick where the last frame was drawn from, DirectionalLight3D and SpotLight3D
 * aim at a target or along a direction (checked when set) without touching their rotation, and tree, inspect and the
 * studio list the raw objects scripts add. Fixtures:
 * test/fixtures/habits (verify_portcam, h06_renderer, port_game, h09_mesh, h14_gltf) and test/fixtures/lights_target.
 */

type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;
type Api = NonNullable<Window["draum"]>;
type Vec = [number, number, number];

let browser: Browser;
/** A page with no game, to read PNG pixels in. */
let plain: Page;

beforeAll(async () => {
  if (!existsSync(path.join(PKG_ROOT, "dist", "lib", "page.js"))) throw new Error("build the engine first: npm run build");
  browser = await chromium.launch({ args: glArgs() });
  plain = await browser.newPage();
});

afterAll(async () => {
  await browser?.close();
});

/** A copy of a fixture game (changed by `edit` first) with a server on it, its jobs, and game pages of its own. */
async function open(fixture: string, edit?: (root: string) => void) {
  const root = mkdtempSync(path.join(tmpdir(), `draum-${path.basename(fixture)}-`));
  cpSync(path.join(PKG_ROOT, "test", "fixtures", fixture), root, { recursive: true });
  edit?.(root);
  const server = await startServer({ root });
  const pages: Page[] = [];
  const job = (j: JobInput): Promise<JobResult> => runJob({ renderer: server.renderer, root }, { cwd: root, ...j } as Job);
  /** The PNG a see job wrote. */
  const png = (r: JobResult) => readFileSync(path.join(root, r.files!.find((f) => f.endsWith(".png"))!));
  /** The summary of a run job, from its trace file. */
  const summary = (r: JobResult) => JSON.parse(readFileSync(path.join(root, r.files!.find((f) => f.endsWith(".json"))!), "utf8")).summary;
  /** The game page: headless (stepped from here) or dev (plays in real time). */
  const page = async (mode: "headless" | "dev" = "headless", viewport = { width: 1280, height: 720 }) => {
    const p = await browser.newPage({ viewport });
    pages.push(p);
    await p.goto(`${server.url}/play.html?mode=${mode}`);
    expect(await p.evaluate(() => window.draumReady)).toMatchObject({ ok: true });
    return p;
  };
  const close = async () => {
    for (const p of pages) await p.close();
    await server.close();
  };
  return { root, url: server.url, job, png, summary, page, close };
}

/** Replaces one text in a file of the copy; the text must be there. */
function replaceIn(root: string, file: string, from: string, to: string) {
  const p = path.join(root, file);
  const text = readFileSync(p, "utf8");
  if (!text.includes(from)) throw new Error(`${file} has no ${from}`);
  writeFileSync(p, text.split(from).join(to));
}

/** Runs fn in the game page with `window.draum` as `a`. */
function inPage<T, A = undefined>(p: Page, fn: (a: Api, arg: A) => T | Promise<T>, arg?: A): Promise<T> {
  return p.evaluate(([src, x]) => new Function("a", "x", `return (${src})(a, x)`)(window.draum!, x), [fn.toString(), arg] as const) as Promise<T>;
}

/** Starts a scene in a headless page and runs it to a time. */
const startAt = (p: Page, scene: string, t: number) =>
  inPage(
    p,
    async (a, [s, at]) => {
      await a.start({ scene: s, input: [] });
      await a.advanceTo(at);
    },
    [scene, t] as [string, number],
  );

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

/** The mean red, green and blue of a PNG frame. */
function meanColor(png: Buffer): Promise<Vec> {
  return plain.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext("2d")!;
    g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += d[i + k];
    return sum.map((s) => s / (d.length / 4)) as Vec;
  }, png.toString("base64"));
}

/** Draws a frame and reads the colour drawn at world points, as the camera the frame was drawn from sees them. */
function colorsAt(p: Page, points: Vec[]): Promise<Vec[]> {
  return inPage(
    p,
    async (a, pts) => {
      await a.render(1);
      const cam = a.engine.lastDrawCamera!;
      const V = cam.position.constructor as new (x: number, y: number, z: number) => { project(c: unknown): { x: number; y: number } };
      const [w, h] = a.engine.header.view;
      const gl = a.engine.renderer!.getContext();
      return pts.map(([x, y, z]) => {
        const s = new V(x, y, z).project(cam);
        const px = new Uint8Array(4);
        gl.readPixels(Math.round(((s.x + 1) / 2) * w), Math.round(((s.y + 1) / 2) * h), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return [px[0], px[1], px[2]];
      });
    },
    points,
  );
}

/** A camera's world position and the way it looks. */
function poseOf(p: Page, which: "drawn" | "free" | string): Promise<{ position: Vec; forward: Vec }> {
  return inPage(
    p,
    (a, w) => {
      const cam = w === "drawn" ? a.engine.lastDrawCamera! : w === "free" ? a.engine.overrideCamera! : (a.engine.tree!.find(w) as unknown as { cam: typeof a.engine.defaultCamera }).cam;
      const V = cam.position.constructor as new () => typeof cam.position;
      // rounded, and -0 as 0
      const r = (v: { x: number; y: number; z: number }) => [v.x, v.y, v.z].map((n) => Math.round(n * 1000) / 1000 + 0) as Vec;
      cam.updateWorldMatrix(true, false);
      return { position: r(cam.getWorldPosition(new V())), forward: r(cam.getWorldDirection(new V())) };
    },
    which,
  );
}

const CUBE_TOP: Vec = [0, 1, 0];
const CUBE_X: Vec = [1, 0, 0];
const CUBE_Z: Vec = [0, 0, 1];
const lit = (c: Vec) => Math.min(...c) > 120;
const dark = (c: Vec) => Math.max(...c) < 20;
const NO_CAMERA = "no camera: drawing from the default camera at (0, 6, 12) looking at (0, 0, 0). Add a Camera3D node, or put a THREE camera in a node with this.add(camera)";
const MUST_AIM = "must be [x, y, z], { x, y, z } or a THREE.Vector3 of finite numbers, or null";

describe("the camera a frame draws from", () => {
  it("verify_portcam: see draws from the raw camera the runner added (at its pose), not from the default camera", async () => {
    const g = await open("habits/verify_portcam");
    try {
      const own = g.png(await g.job({ kind: "see", at: [1] }));
      const fallback = g.png(await g.job({ kind: "see", at: [1], camera: { position: [0, 6, 12], target: [0, 0, 0] } }));
      const pose = g.png(await g.job({ kind: "see", at: [1], camera: { position: [12, 3, 0], target: [0, 1, -10] } }));
      expect(await differ(own, fallback)).toBeGreaterThan(0.2);
      expect(await differ(own, pose)).toBeLessThan(0.01);
      const p = await g.page();
      await startAt(p, "scenes/main.scene.js", 1);
      expect(await inPage(p, (a) => a.cameraInfo())).toEqual({ source: "raw", name: "", path: "Main/Runner", type: "PerspectiveCamera", position: [12, 3, 0] });
      expect(await inPage(p, (a) => a.summary().camera.source)).toBe("raw");
    } finally {
      await g.close();
    }
  });

  it("h06 cam.scene.js: see draws from CamProbe's camera at (6, 2, 0)", async () => {
    const g = await open("habits/h06_renderer");
    try {
      const scene = "scenes/cam.scene.js";
      const own = g.png(await g.job({ kind: "see", scene, at: [1] }));
      // (6, 2, 0) in CamProbe, which is at (0, 1, 0); it looked at (0, 1, 0) before it was added
      const pose = g.png(await g.job({ kind: "see", scene, at: [1], camera: { position: [6, 3, 0], target: [0, 2, 0] } }));
      const fallback = g.png(await g.job({ kind: "see", scene, at: [1], camera: { position: [0, 6, 12], target: [0, 0, 0] } }));
      expect(await differ(own, pose)).toBeLessThan(0.01);
      // both look at the box over the same sky: the ground and the box move (about 15% of the pixels)
      expect(await differ(own, fallback)).toBeGreaterThan(0.1);
      const p = await g.page();
      await startAt(p, scene, 1);
      expect(await inPage(p, (a) => a.cameraInfo())).toEqual({ source: "raw", name: "", path: "World/CamProbe", type: "PerspectiveCamera", position: [6, 2, 0] });
    } finally {
      await g.close();
    }
  });

  it("port_game: the raw hemisphere and sun light the scene, the default lights stay off, and a red hemisphere tints the frame", async () => {
    const g = await open("habits/port_game");
    const red = await open("habits/port_game", (root) => replaceIn(root, "scripts/runner.js", "new THREE.HemisphereLight(0xffffff, 0x444444, 0.6)", "new THREE.HemisphereLight(0xff0000, 0xff0000, 3.0)"));
    try {
      const p = await g.page();
      await startAt(p, "scenes/main.scene.js", 1);
      expect(await inPage(p, (a) => a.lightsInfo())).toEqual({ raw: 2, rig: false });
      await inPage(p, (a) => a.render(1));
      expect(await inPage(p, (a) => !!a.engine.tree!.scene.getObjectByName("default-lights"))).toBe(false);
      // the green ground goes olive and the white lane markers pink (the sky, the fog colour, stays)
      const [r0, g0] = await meanColor(g.png(await g.job({ kind: "see", at: [1] })));
      const [r1, g1] = await meanColor(red.png(await red.job({ kind: "see", at: [1] })));
      expect(r1).toBeGreaterThan(r0 + 5);
      expect(r1 - g1).toBeGreaterThan(r0 - g0 + 10);
    } finally {
      await g.close();
      await red.close();
    }
  });

  it("raw lights alone turn the default lights off; a scene with no light at all gets them", async () => {
    const g = await open("lights_target");
    try {
      const p = await g.page();
      await startAt(p, "scenes/raw_lights.scene.js", 0.2);
      expect(await inPage(p, (a) => a.lightsInfo())).toEqual({ raw: 1, rig: false });
      const [top] = await colorsAt(p, [CUBE_TOP]);
      // only the red hemisphere lights the white cube
      expect(top[0]).toBeGreaterThan(100);
      expect(top[1]).toBeLessThan(20);
      expect(await inPage(p, (a) => !!a.engine.tree!.scene.getObjectByName("default-lights"))).toBe(false);
      await startAt(p, "scenes/freed_camera.scene.js", 0.2);
      expect(await inPage(p, (a) => a.lightsInfo())).toEqual({ raw: 0, rig: true });
      await inPage(p, (a) => a.render(1));
      expect(await inPage(p, (a) => !!a.engine.tree!.scene.getObjectByName("default-lights"))).toBe(true);
    } finally {
      await g.close();
    }
  });

  it("a Camera3D that is freed hands over to the raw camera in the scene", async () => {
    const g = await open("lights_target");
    try {
      const p = await g.page();
      await startAt(p, "scenes/freed_camera.scene.js", 0.2);
      expect(await inPage(p, (a) => a.cameraInfo())).toEqual({ source: "Camera3D", name: "Cam", path: "Main/Cam", type: "PerspectiveCamera", position: [0, 2, 8] });
      await inPage(p, (a) => a.advance(0.5));
      expect(await inPage(p, (a) => a.engine.tree!.find("Cam"))).toBeNull();
      expect(await inPage(p, (a) => a.cameraInfo())).toEqual({ source: "raw", name: "", path: "Main/Holder", type: "PerspectiveCamera", position: [5, 2, 5] });
      await inPage(p, (a) => a.render(1));
      expect(await inPage(p, (a) => a.engine.lastDrawCamera === (a.engine.tree!.find("Holder") as unknown as { cam: unknown }).cam)).toBe(true);
      // a camera the script sets is tree.camera's
      await inPage(p, (a) => {
        const t = a.engine.tree!;
        t.camera = (t.find("Holder") as unknown as { cam: typeof t.camera }).cam;
      });
      expect(await inPage(p, (a) => a.cameraInfo().source)).toBe("tree.camera");
      expect((await inPage(p, (a) => a.summary().warnings)).map((w) => w.text)).not.toContain(NO_CAMERA);
    } finally {
      await g.close();
    }
  });

  it("a frame draws from the player's raw camera, not from a CubeCamera's or from one in an asset's model", async () => {
    const g = await open("lights_target");
    try {
      const p = await g.page();
      await startAt(p, "scenes/props.scene.js", 0.2);
      expect(await inPage(p, (a) => a.cameraInfo())).toEqual({ source: "raw", name: "", path: "Main/Player", type: "PerspectiveCamera", position: [5, 2, 5] });
      await inPage(p, (a) => a.render(1));
      expect(await inPage(p, (a) => a.engine.lastDrawCamera === (a.engine.tree!.find("Player") as unknown as { cam: unknown }).cam)).toBe(true);
      // without the player, neither is taken: the default camera draws
      await inPage(p, async (a) => {
        a.engine.tree!.find("Player")!.queueFree();
        await a.advance(0.1);
      });
      expect(await inPage(p, (a) => a.cameraInfo().source)).toBe("default");
    } finally {
      await g.close();
    }
  });

  it("a light in an asset's model is the asset's: with no light node the default lights still draw", async () => {
    const g = await open("lights_target");
    try {
      const p = await g.page();
      await startAt(p, "scenes/props.scene.js", 0.2);
      expect(await inPage(p, (a) => a.lightsInfo())).toEqual({ raw: 0, rig: true });
      const [top] = await colorsAt(p, [CUBE_TOP]);
      expect(lit(top)).toBe(true);
      expect(await inPage(p, (a) => !!a.engine.tree!.scene.getObjectByName("default-lights"))).toBe(true);
      // tree lists no raw row for it either
      expect((await g.job({ kind: "tree", scene: "scenes/props.scene.js" })).text).not.toContain("PointLight");
    } finally {
      await g.close();
    }
  });

  it("with no camera the default one draws and the run warns once, with the camera line's data", async () => {
    const g = await open("lights_target");
    try {
      const scene = "scenes/no_camera.scene.js";
      // a frame every tick, then the summary: one warning
      const s = g.summary(await g.job({ kind: "run", scene, seconds: 0.5, frames: true }));
      expect(s.warnings.map((w: { text: string }) => w.text)).toEqual([NO_CAMERA]);
      expect(s.camera).toEqual({ source: "default", name: "", path: null, type: "PerspectiveCamera", position: [0, 6, 12] });
      // a run that draws nothing warns from its summary
      const quiet = g.summary(await g.job({ kind: "run", scene, seconds: 0.5 }));
      expect(quiet.warnings.map((w: { text: string }) => w.text)).toEqual([NO_CAMERA]);
      const seen = await g.job({ kind: "see", scene, at: [0.25, 0.5] });
      expect(seen.text.split(NO_CAMERA).length - 1).toBe(1);
      // once per start
      const p = await g.page();
      for (let i = 0; i < 2; i++) {
        await startAt(p, scene, 0.2);
        for (let k = 0; k < 3; k++) await inPage(p, (a) => a.render(1));
        await inPage(p, (a) => a.summary());
        expect(await inPage(p, (a) => a.engine.tree!.trace.events.filter((e) => e.kind === "warn").map((e) => e.text))).toEqual([NO_CAMERA]);
      }
      // a frame drawn from a `see --camera` camera is not drawn from the default one: no warning, the summary says default
      const own = await g.job({ kind: "see", scene, at: [0.5], camera: { position: [3, 3, 3], target: [0, 0, 0] } });
      expect(own.text).not.toContain("no camera");
      await startAt(p, scene, 0.2);
      const under = await inPage(p, async (a) => {
        a.setCamera({ position: [3, 3, 3], target: [0, 0, 0] });
        await a.render(1);
        const s = a.summary();
        return { warnings: s.warnings.map((w) => w.text), source: s.camera.source };
      });
      expect(under).toEqual({ warnings: [], source: "default" });
      await inPage(p, async (a) => {
        a.setCamera(null);
        await a.render(1);
      });
      expect((await inPage(p, (a) => a.summary().warnings)).map((w) => w.text)).toEqual([NO_CAMERA]);
      // a scene with a camera does not warn
      await startAt(p, "scenes/main.scene.js", 0.2);
      await inPage(p, (a) => a.render(1));
      expect((await inPage(p, (a) => a.summary().warnings)).length).toBe(0);
    } finally {
      await g.close();
    }
  });

  it("a camera made after ready()'s awaited load does not warn: in the studio before the first tick, nor after a scene change", async () => {
    const g = await open("lights_target");
    try {
      const scene = "scenes/late_camera.scene.js";
      const warns = (p: Page) => inPage(p, (a) => a.engine.tree!.trace.events.filter((e) => e.kind === "warn").map((e) => e.text));
      const dev = await g.page("dev");
      await inPage(dev, (a, s) => a.start({ scene: s }), scene);
      await dev.waitForFunction(() => {
        const a = window.draum!;
        const cam = (a.engine.tree?.find("Loader") as unknown as { cam?: unknown } | null)?.cam;
        return !!cam && a.engine.lastDrawCamera === cam;
      });
      expect(await warns(dev)).toEqual([]);
      // headless, a frame after each tick: the scene changed to draws before its load arrives, and does not warn
      const p = await g.page();
      await startAt(p, "scenes/main.scene.js", 0.1);
      await inPage(p, (a, s) => a.engine.tree!.changeScene(s), scene);
      for (let i = 0; i < 4; i++) await inPage(p, (a) => a.stepTicks(1));
      expect(await inPage(p, (a) => a.cameraInfo())).toEqual({ source: "raw", name: "", path: "Main/Loader", type: "PerspectiveCamera", position: [5, 2, 6] });
      expect(await warns(p)).toEqual([]);
      // live delivery, as the studio plays: the fetch and the .json() each arrive at a later tick, so the scene's first
      // whole ticks end before the camera is made, and their frames do not warn while the loads are on their way
      await startAt(p, "scenes/main.scene.js", 0.1);
      const early = await inPage(
        p,
        async (a, s) => {
          a.engine.loadPolicy = { kind: "live" };
          a.engine.tree!.changeScene(s);
          for (let i = 0; i < 4; i++) {
            await a.stepTicks(1);
            await a.render(1);
          }
          return a.cameraInfo().source;
        },
        scene,
      );
      // the loads have not arrived in these ticks (they take wall time); the camera comes once they do
      expect(early).toBe("default");
      for (let i = 0; i < 100 && (await inPage(p, (a) => a.cameraInfo().source)) === "default"; i++) {
        await p.waitForTimeout(20);
        await inPage(p, async (a) => {
          await a.stepTicks(1);
          await a.render(1);
        });
      }
      expect(await inPage(p, (a) => a.cameraInfo().source)).toBe("raw");
      expect(await warns(p)).toEqual([]);
      expect((await inPage(p, (a) => a.summary().warnings)).map((w) => w.text)).toEqual([]);
    } finally {
      await g.close();
    }
  });

  it("a raw camera made with window.innerWidth / innerHeight in a 1000×700 dev page draws at the game's 16:9, the game reads it so, and clicks and edit mode see that frame", async () => {
    const g = await open("lights_target");
    try {
      const p = await g.page("dev", { width: 1000, height: 700 });
      await inPage(p, (a) => a.start({ scene: "scenes/window_camera.scene.js" }));
      await p.waitForFunction(() => {
        const a = window.draum!;
        const cam = (a.engine.tree?.find("Viewer") as unknown as { cam?: unknown } | null)?.cam;
        return !!cam && a.engine.lastDrawCamera === cam;
      });
      type Projected = { projectionMatrix: { elements: number[] } };
      const r = await inPage(p, async (a) => {
        const t = a.engine.tree!;
        const v = t.find("Viewer") as unknown as { madeAspect: number; cam: Projected & { aspect: number } };
        const mesh = (t.find("Cube") as unknown as { object: { onBeforeRender: (r: unknown, s: unknown, cam: Projected) => void } }).object;
        let drawn = 0;
        mesh.onBeforeRender = (_r, _s, cam) => {
          drawn = cam.projectionMatrix.elements[5] / cam.projectionMatrix.elements[0];
        };
        await a.render(1);
        const m = v.cam.projectionMatrix.elements;
        return { made: v.madeAspect, aspect: v.cam.aspect, projected: m[5] / m[0], drawn, source: a.cameraInfo().source };
      });
      expect(r.made).toBeCloseTo(1000 / 700, 6);
      // the frame draws at the view's shape, and the game's camera has it too (set at the tick boundary)
      expect(r.drawn).toBeCloseTo(16 / 9, 6);
      expect(r.aspect).toBeCloseTo(16 / 9, 6);
      expect(r.projected).toBeCloseTo(16 / 9, 6);
      expect(r.source).toBe("raw");
      // a click near the cube's right edge as the frame shows it picks the cube (at the camera's own aspect it would miss)
      const pick = await inPage(p, (a) => {
        type Cam = Projected & { aspect: number; position: { constructor: new (x: number, y: number, z: number) => { project(c: unknown): { x: number; y: number } } }; clone(): Cam; updateProjectionMatrix(): void; updateMatrixWorld(): void };
        const t = a.engine.tree!;
        const shown = (t.find("Viewer") as unknown as { cam: Cam }).cam.clone();
        shown.aspect = 16 / 9;
        shown.updateProjectionMatrix();
        shown.updateMatrixWorld();
        const s = new shown.position.constructor(0.9, 0, 1).project(shown);
        return { hit: a.pick((s.x + 1) / 2, (1 - s.y) / 2)?.id ?? null, cube: t.find("Cube")!.id };
      });
      expect(pick.hit).toBe(pick.cube);
      // the game's own ray through that point of the canvas hits the cube too
      await inPage(p, (a) => {
        const t = a.engine.tree!;
        type Cam = { aspect: number; position: { constructor: new (x: number, y: number, z: number) => { project(c: unknown): { x: number; y: number } } }; clone(): Cam; updateProjectionMatrix(): void; updateMatrixWorld(): void };
        const v = t.find("Viewer") as unknown as { cam: Cam; probe: number[] | null; hit: string };
        const shown = v.cam.clone();
        shown.aspect = 16 / 9;
        shown.updateProjectionMatrix();
        shown.updateMatrixWorld();
        const s = new shown.position.constructor(0.9, 0, 1).project(shown);
        v.hit = "";
        v.probe = [s.x, s.y];
      });
      await p.waitForFunction(() => (window.draum!.engine.tree!.find("Viewer") as unknown as { hit: string }).hit !== "");
      expect(await inPage(p, (a) => (a.engine.tree!.find("Viewer") as unknown as { hit: string }).hit)).toBe("Cube");
      // edit mode starts at the drawn camera's pose
      const pose = await inPage(p, (a) => {
        a.editor!.enable(true);
        const at = a.editor!.cameraPose().position.map((n) => Math.round(n * 1000) / 1000 + 0);
        a.editor!.disable();
        return at;
      });
      expect(pose).toEqual([0, 3, 8]);
    } finally {
      await g.close();
    }
  });

  it("the game's camera takes the view's aspect at each tick: run and run --frames read the same camera, a Camera3D's lens too", async () => {
    const g = await open("lights_target");
    const square = await open("lights_target", (root) => replaceIn(root, "game.js", "view: [1280, 720]", "view: [800, 800]"));
    try {
      const values = async (game: typeof g, scene: string, node: string, frames: boolean) =>
        game.summary(await game.job({ kind: "run", scene, seconds: 1, frames, trace: [`${node}.hits`, `${node}.aspect`], every: 0.25 })).samples.map((x: { values: Record<string, unknown> }) => x.values);
      // a square raw camera: 16:9 from the first tick (samples are rounded), so the point is on screen in all 60 ticks
      const quiet = await values(g, "scenes/aspect.scene.js", "Probe", false);
      expect(quiet.at(-1)).toEqual({ "Probe.hits": 60, "Probe.aspect": 1.778 });
      expect(await values(g, "scenes/aspect.scene.js", "Probe", true)).toEqual(quiet);
      // a Camera3D's lens (made at 16:9) in an 800×800 view: square in both, so the point is off screen in every tick
      const lens = await values(square, "scenes/lens_aspect.scene.js", "Lens", false);
      expect(lens.at(-1)).toEqual({ "Lens.hits": 0, "Lens.aspect": 1 });
      expect(await values(square, "scenes/lens_aspect.scene.js", "Lens", true)).toEqual(lens);
    } finally {
      await g.close();
      await square.close();
    }
  });

  it("a frame looks for the game's camera once, and its lights do not look again", async () => {
    const g = await open("lights_target");
    try {
      const p = await g.page();
      const walks = (scene: string) =>
        inPage(
          p,
          async (a, s) => {
            await a.start({ scene: s, input: [] });
            await a.advance(0.1);
            const e = a.engine;
            const own = e.findInScene.bind(e);
            let n = 0;
            e.findInScene = (t, lights) => {
              n++;
              return own(t, lights);
            };
            await a.render(1);
            e.findInScene = own;
            return n;
          },
          scene,
        );
      // a light node and a raw camera: the camera walk stops at the camera, and the light's shadows use it
      expect(await walks("scenes/window_camera.scene.js")).toBe(1);
      // no light node: one walk finds the raw camera and the raw light
      expect(await walks("scenes/raw_lights.scene.js")).toBe(1);
    } finally {
      await g.close();
    }
  });

  it("the free camera starts where the last frame was drawn from, and from the default camera before any frame", async () => {
    const g = await open("lights_target");
    try {
      const p = await g.page();
      await startAt(p, "scenes/freed_camera.scene.js", 0.2);
      // nothing drawn yet in this page: the default camera's pose
      await inPage(p, (a) => a.setFree(true));
      const start = await poseOf(p, "free");
      expect(start.position).toEqual([0, 6, 12]);
      const toOrigin = Math.hypot(6, 12);
      expect(start.forward).toEqual([0, -Math.round((6 / toOrigin) * 1000) / 1000, -Math.round((12 / toOrigin) * 1000) / 1000]);
      await inPage(p, (a) => a.setFree(false));
      // the raw camera draws after the Camera3D leaves
      await inPage(p, (a) => a.advance(0.5));
      await inPage(p, (a) => a.render(1));
      const drawn = await poseOf(p, "Holder");
      expect(await poseOf(p, "drawn")).toEqual(drawn);
      await inPage(p, (a) => a.setFree(true));
      expect(await poseOf(p, "free")).toEqual(drawn);
      expect(drawn.position).toEqual([5, 2, 5]);
    } finally {
      await g.close();
    }
  });
});

describe("light target and direction", () => {
  it("lights_target: a DirectionalLight3D with target [0, 0, 0] above the cube lights its top only", async () => {
    const g = await open("lights_target");
    try {
      const p = await g.page();
      await startAt(p, "scenes/main.scene.js", 0.5);
      const [top, x, z] = await colorsAt(p, [CUBE_TOP, CUBE_X, CUBE_Z]);
      expect(lit(top)).toBe(true);
      expect(dark(x)).toBe(true);
      expect(dark(z)).toBe(true);
      // the three.js light shines straight down; the node keeps its default rotation
      const r = await inPage(p, (a) => {
        const sun = a.engine.tree!.find("Sun") as unknown as { light: { position: { clone(): { sub(v: unknown): { normalize(): { x: number; y: number; z: number } } } }; target: { position: unknown } } };
        const d = sun.light.position.clone().sub(sun.light.target.position).normalize();
        return { fromLight: [d.x, d.y, d.z].map((n) => Math.round(n * 1000) / 1000 + 0), rotation: a.sample(["Sun.rotation"])["Sun.rotation"] };
      });
      expect(r.fromLight).toEqual([0, 1, 0]);
      expect(r.rotation).toEqual([-0.9, 0.5, 0]);
      // with neither, the node's −Z aims it: down and toward −x and −z, so the +x and +z faces are lit too
      await inPage(p, (a) => {
        (a.engine.tree!.find("Sun") as unknown as { target: unknown }).target = null;
      });
      const [top2, x2, z2] = await colorsAt(p, [CUBE_TOP, CUBE_X, CUBE_Z]);
      expect([lit(top2), lit(x2), lit(z2)]).toEqual([true, true, true]);
    } finally {
      await g.close();
    }
  });

  it("the node's rotation in a run equals the one after frames are drawn (see)", async () => {
    const g = await open("lights_target");
    try {
      const s = g.summary(await g.job({ kind: "run", seconds: 1, trace: ["Sun.rotation"], every: 0.25 }));
      const run = s.samples.map((x: { values: Record<string, unknown> }) => x.values["Sun.rotation"]);
      expect(new Set(run.map((v: unknown) => JSON.stringify(v)))).toEqual(new Set([JSON.stringify([-0.9, 0.5, 0])]));
      const p = await g.page();
      await startAt(p, "scenes/main.scene.js", 0);
      const seen: unknown[] = [];
      for (let i = 0; i < 4; i++) {
        seen.push(
          await inPage(p, async (a) => {
            await a.advance(0.25);
            await a.render(1);
            return a.sample(["Sun.rotation"])["Sun.rotation"];
          }),
        );
      }
      expect(seen).toEqual(run.slice(1));
    } finally {
      await g.close();
    }
  });

  it("aims while the tree is paused: a new direction shows in the next frame", async () => {
    const g = await open("lights_target");
    try {
      const p = await g.page();
      await startAt(p, "scenes/main.scene.js", 0.2);
      await inPage(p, async (a) => {
        const t = a.engine.tree!;
        t.paused = true;
        await a.advance(0.1);
        const sun = t.find("Sun") as unknown as { target: unknown; direction: unknown };
        sun.target = null;
        sun.direction = [-1, 0, 0];
        await a.advance(0.1);
      });
      expect(await inPage(p, (a) => a.engine.tree!.paused)).toBe(true);
      const [top, x, z] = await colorsAt(p, [CUBE_TOP, CUBE_X, CUBE_Z]);
      expect(lit(x)).toBe(true);
      expect(dark(top)).toBe(true);
      expect(dark(z)).toBe(true);
      expect(await inPage(p, (a) => a.sample(["Sun.rotation"])["Sun.rotation"])).toEqual([-0.9, 0.5, 0]);
    } finally {
      await g.close();
    }
  });

  it("a DirectionalLight3D's shadows follow a raw camera as they follow a Camera3D: 12 m in front of it", async () => {
    const g = await open("lights_target");
    try {
      const p = await g.page();
      await startAt(p, "scenes/window_camera.scene.js", 0.2);
      await inPage(p, (a) => a.render(1));
      const r = await inPage(p, (a) => {
        type V3 = { x: number; y: number; z: number; clone(): V3; addScaledVector(v: V3, s: number): V3; distanceTo(v: V3): number; length(): number };
        const t = a.engine.tree!;
        const cam = (t.find("Viewer") as unknown as { cam: { getWorldPosition(v: V3): V3; getWorldDirection(v: V3): V3; position: { constructor: new () => V3 } } }).cam;
        const V = cam.position.constructor;
        const focus = cam.getWorldPosition(new V()).addScaledVector(cam.getWorldDirection(new V()), 12);
        const target = (t.find("Sun") as unknown as { light: { target: { position: V3 } } }).light.target.position;
        return { off: target.distanceTo(focus), fromOrigin: focus.length() };
      });
      expect(r.off).toBeLessThan(1e-6);
      expect(r.fromOrigin).toBeGreaterThan(1);
    } finally {
      await g.close();
    }
  });

  it("a SpotLight3D aims its three.js target at `target`, along `direction`, or along its −Z", async () => {
    const g = await open("lights_target");
    try {
      const p = await g.page();
      await startAt(p, "scenes/spot.scene.js", 0.2);
      const aim = () =>
        inPage(p, async (a) => {
          await a.render(1);
          const spot = a.engine.tree!.find("Spot") as unknown as {
            light: { getWorldPosition(v: unknown): { x: number; y: number; z: number }; target: { getWorldPosition(v: unknown): { x: number; y: number; z: number } } };
            position: { constructor: new () => unknown };
          };
          const V = spot.position.constructor;
          const from = spot.light.getWorldPosition(new V());
          const to = spot.light.target.getWorldPosition(new V());
          const d = [to.x - from.x, to.y - from.y, to.z - from.z];
          const len = Math.hypot(...d);
          return d.map((n) => Math.round((n / len) * 1000) / 1000 + 0);
        });
      const toCentre = Math.hypot(3, 5);
      expect(await aim()).toEqual([-Math.round((3 / toCentre) * 1000) / 1000, -Math.round((5 / toCentre) * 1000) / 1000, 0]);
      await inPage(p, (a) => {
        const spot = a.engine.tree!.find("Spot") as unknown as { target: unknown; direction: unknown };
        spot.target = null;
        spot.direction = [0, -2, 0];
      });
      expect(await aim()).toEqual([0, -1, 0]);
      await inPage(p, (a) => {
        (a.engine.tree!.find("Spot") as unknown as { direction: unknown }).direction = null;
      });
      expect(await aim()).toEqual([0, 0, -1]);
      expect(await inPage(p, (a) => a.sample(["Spot.rotation"])["Spot.rotation"])).toEqual([0, 0, 0]);
    } finally {
      await g.close();
    }
  });

  it("a bad target or direction fails where it is written: at the node() call in a plain run, at a script's assignment", async () => {
    const g = await open("lights_target", (root) => replaceIn(root, "scenes/main.scene.js", "target: [0, 0, 0]", "target: 'Cube'"));
    try {
      const s = g.summary(await g.job({ kind: "run", seconds: 0.2 }));
      expect(s.errors.map((e: { message: string }) => e.message)).toEqual([`scenes/main.scene.js:9:3: DirectionalLight3D.target ${MUST_AIM}, got "Cube"`]);
      // the scene was not made, so its Camera3D is not missing: no no-camera warning, in a run nor in see
      expect(s.warnings).toEqual([]);
      expect((await g.job({ kind: "see", at: [0.2] })).text).not.toContain("no camera");
      const p = await g.page();
      await startAt(p, "scenes/spot.scene.js", 0.1);
      const set = await inPage(p, (a) => {
        const spot = a.engine.tree!.find("Spot") as unknown as { direction: unknown; target: unknown };
        const V = (spot as unknown as { position: { constructor: new (x: number, y: number, z: number) => unknown } }).position.constructor;
        const fails = (key: "direction" | "target", v: unknown) => {
          try {
            spot[key] = v;
            return null;
          } catch (e) {
            return (e as Error).message;
          }
        };
        // a NaN or an Infinity (a direction divided by a zero length) would put the light at NaN: it fails too
        const messages = [fails("direction", [0, -1]), fails("direction", [0, -1, 0 / 0]), fails("target", new V(0, 1 / 0, 0))];
        return { messages, kept: [spot.direction, spot.target] };
      });
      expect(set).toEqual({
        messages: [`scenes/spot.scene.js:8:3: SpotLight3D.direction ${MUST_AIM}, got [0, -1]`, `scenes/spot.scene.js:8:3: SpotLight3D.direction ${MUST_AIM}, got [0, -1, NaN]`, `scenes/spot.scene.js:8:3: SpotLight3D.target ${MUST_AIM}, got Vector3 [0, Infinity, 0]`],
        kept: [null, [0, 0, 0]],
      });
    } finally {
      await g.close();
    }
  });

  it("an aim a script declares as a class field is checked too, and a light that fails to enter leaves the light count right", async () => {
    const g = await open("lights_target");
    try {
      const p = await g.page();
      await startAt(p, "scenes/bad_spot.scene.js", 0.1);
      expect((await inPage(p, (a) => a.summary().errors)).map((e) => e.message)).toEqual([`scenes/bad_spot.scene.js:8:3: BadSpot.direction ${MUST_AIM}, got [0, -1]`]);
      const good = await inPage(p, (a) => {
        const spot = a.engine.tree!.find("Good") as unknown as { target: unknown };
        const before = spot.target;
        try {
          spot.target = "Cube";
          return { before, error: null };
        } catch (e) {
          return { before, error: (e as Error).message };
        }
      });
      expect(good).toEqual({ before: [0, 0, 0], error: `scenes/bad_spot.scene.js:9:3: FieldSpot.target ${MUST_AIM}, got "Cube"` });
      expect(await inPage(p, (a) => a.engine.tree!.lights)).toBe(2);
      // a scene with no light node: none is counted, and the default lights draw
      await inPage(p, async (a) => {
        a.engine.tree!.changeScene("scenes/freed_camera.scene.js");
        await a.advance(0.1);
      });
      expect(await inPage(p, (a) => a.engine.tree!.lights)).toBe(0);
      expect(await inPage(p, (a) => a.lightsInfo())).toEqual({ raw: 0, rig: true });
    } finally {
      await g.close();
    }
  });
});

describe("raw three.js objects in tree, inspect and the studio", () => {
  it("h09_mesh: tree lists the torus a script added to tree.scene, outside every node; lenses and lights are not listed", async () => {
    const g = await open("habits/h09_mesh");
    try {
      const r = await g.job({ kind: "tree" });
      expect(r.text).toContain("\ntree.scene (outside nodes)  Scene  objects added to tree.scene, not to a node\n  Torus  Mesh (raw)  (-3, 1, 0)  ");
      expect(r.text).toMatch(/\n {2}Cam {2}Camera3D {2}\(0, 6, 10\) {2}scenes\/probe\.scene\.js:7:3\n/);
      expect(r.text.match(/\(raw\)/g)).toHaveLength(1);
      expect(r.text).toMatch(/\n9 nodes in the tree\ncamera: Camera3D Cam \(World\/Cam\)$/);
    } finally {
      await g.close();
    }
  });

  it("h14_gltf: tree lists the glTF scenes a script added to a node as Group (raw)", async () => {
    const g = await open("habits/h14_gltf");
    try {
      const r = await g.job({ kind: "tree" });
      expect(r.text).toContain("\n    Body  MeshInstance3D  scenes/probe.scene.js:13:5\n    AuxScene  Group (raw)  (2, -0.5, 0)  raw three.js object\n    AuxScene  Group (raw)  (-2, -0.5, 0)  raw three.js object\n");
      expect(r.text.match(/\(raw\)/g)).toHaveLength(2);
    } finally {
      await g.close();
    }
  });

  it("an asset's parts and instanced meshes are not raw objects", async () => {
    const g = await open("tools");
    try {
      const r = await g.job({ kind: "tree", at: 1 });
      expect(r.text).toContain("  Crate  Asset  (3, 0, -2)  assets/sunk.asset.js  scenes/main.scene.js:11:3\n");
      expect(r.text).not.toContain("(raw)");
    } finally {
      await g.close();
    }
  });

  it("a node lists ten raw objects, then counts the rest", async () => {
    const g = await open("habits/verify_portcam");
    try {
      const r = await g.job({ kind: "tree", at: 8 });
      const rows = r.text.split("\n");
      const at = rows.findIndex((l) => l.startsWith("  Runner  Runner: Node3D"));
      expect(rows.slice(at + 1, at + 4)).toEqual(["    PerspectiveCamera (raw)  (12, 3, 0)  raw three.js object", "    HemisphereLight (raw)  (0, 1, 0)  raw three.js object","    DirectionalLight (raw)  (5, 15, 5)  raw three.js object"]);
      expect(rows.slice(at + 1, at + 11).every((l) => l.includes("(raw)"))).toBe(true);
      expect(rows[at + 11]).toMatch(/^ {4}… \d+ more raw objects? {2}raw three\.js objects$/);
    } finally {
      await g.close();
    }
  });

  it("inspect prints a three.js object in a script field with its type and position", async () => {
    const g = await open("habits/h06_renderer");
    try {
      const r = await g.job({ kind: "inspect", node: "CamProbe", scene: "scenes/cam.scene.js" });
      expect(r.text).toContain("\nscript fields (CamProbe):\n  cam PerspectiveCamera at (6, 2, 0)\n");
    } finally {
      await g.close();
    }
  });

  it("the studio's tree shows raw objects as greyed rows that cannot be selected, and counts them on a closed row", async () => {
    const g = await open("habits/h14_gltf");
    try {
      const p = await g.page();
      await startAt(p, "scenes/probe.scene.js", 0.5);
      const snap = await inPage(p, (a) => {
        const s = a.snapshot();
        const probe = s.children![0].children!.find((c) => c.name === "Probe")!;
        return { raw: probe.raw, outside: s.outside ?? null, children: probe.children!.map((c) => c.name) };
      });
      expect(snap.raw!.map((r) => [r.name, r.type])).toEqual([
        ["AuxScene", "Group"],
        ["AuxScene", "Group"],
      ]);
      expect(snap.children).toEqual(["Body"]);
      expect(snap.outside).toBeNull();
      const studio = await browser.newPage({ viewport: { width: 1400, height: 900 } });
      try {
        await studio.goto(g.url);
        // Probe is two levels down, so it starts closed: its row counts the raw objects
        const probe = studio.locator('.tree .node:has(> .row > .nm:text-is("Probe"))').first();
        await expect.poll(() => probe.locator(":scope > .row").first().textContent(), { timeout: 30_000 }).toContain("+2 raw");
        await probe.locator(":scope > .row .twisty").first().click();
        const rows = probe.locator(":scope > .row.more");
        expect(await rows.allTextContents()).toEqual(["AuxSceneGroup (raw)", "AuxSceneGroup (raw)"]);
        expect(await probe.locator(":scope > .row").first().textContent()).not.toContain("raw");
        // a raw row does not change the selection
        const selected = () => studio.locator(".tree .row.sel").allTextContents();
        const before = await selected();
        await rows.first().click();
        expect(await selected()).toEqual(before);
      } finally {
        await studio.close();
      }
    } finally {
      await g.close();
    }
  });
});
