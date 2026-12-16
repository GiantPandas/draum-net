import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PKG_ROOT } from "../src/node/paths.ts";
import { glArgs } from "../src/node/renderer.ts";
import { startServer, type Running } from "../src/node/server.ts";

/**
 * Shader assets in a headless page (test/fixtures/shaders): materials that move with time, params, extended materials
 * on skinned assets and instanced crowds, screen effects, broken shaders, and the dev page swapping a changed shader
 * into the running game.
 */

let root: string;
let server: Running;
let browser: Browser;
let page: Page;
/** A page with no game, to read pixels in: the game page's fetch and createImageBitmap are game loads, delivered at ticks. */
let plain: Page;

interface Mat {
  uuid: string;
  name: string;
  type: string;
  uniforms?: Record<string, { value: unknown }>;
  onBeforeCompile?: unknown;
}
interface Prog {
  cacheKey: string;
  vertexShader: WebGLShader;
  fragmentShader: WebGLShader;
}

beforeAll(async () => {
  if (!existsSync(path.join(PKG_ROOT, "dist", "lib", "page.js"))) throw new Error("build the engine first: npm run build");
  root = mkdtempSync(path.join(tmpdir(), "draum-shaders-"));
  cpSync(path.join(PKG_ROOT, "test", "fixtures", "shaders"), root, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) });
  server = await startServer({ root, watch: true });
  browser = await chromium.launch({ args: glArgs() });
  page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  plain = await browser.newPage();
  await page.goto(`${server.url}/play.html?mode=headless`);
  expect(await page.evaluate(() => window.draumReady)).toEqual({ ok: true, problems: [] });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

/** Starts a scene and runs it to a time. */
const startAt = (scene: string, t: number) =>
  page.evaluate(
    async ([s, at]) => {
      const api = window.draum!;
      await api.start({ scene: s, input: [] });
      await api.advanceTo(at);
    },
    [scene, t] as const,
  );

/** The frame now, as PNG bytes. */
async function shot(): Promise<Buffer> {
  await page.evaluate(() => window.draum!.render(1));
  return page.locator("#stage").screenshot({ type: "png" });
}

/** How two frames differ: the largest channel difference (0–255) and the share of pixels that differ at all. */
function compare(a: Buffer, b: Buffer): Promise<{ max: number; changed: number }> {
  return plain.evaluate(
    async ([x, y]) => {
      const pixels = async (b64: string) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = new OffscreenCanvas(bmp.width, bmp.height);
        const g = c.getContext("2d")!;
        g.drawImage(bmp, 0, 0);
        return g.getImageData(0, 0, bmp.width, bmp.height).data;
      };
      const [p, q] = [await pixels(x), await pixels(y)];
      let max = 0;
      let changed = 0;
      for (let i = 0; i < p.length; i += 4) {
        const d = Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2]));
        max = Math.max(max, d);
        if (d) changed++;
      }
      return { max, changed: changed / (p.length / 4) };
    },
    [a.toString("base64"), b.toString("base64")] as const,
  );
}

/** The share of size × size cells of a frame (from its bottom-left, as gl_FragCoord counts) that are not one colour. */
function mixedCells(png: Buffer, size: number): Promise<number> {
  return plain.evaluate(
    async ([b64, n]) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext("2d")!;
      g.drawImage(bmp, 0, 0);
      const { data, width, height } = g.getImageData(0, 0, bmp.width, bmp.height);
      let mixed = 0;
      let cells = 0;
      for (let y0 = height % n; y0 + n <= height; y0 += n) {
        for (let x0 = 0; x0 + n <= width; x0 += n) {
          cells++;
          const i0 = (y0 * width + x0) * 4;
          let same = true;
          for (let y = y0; y < y0 + n && same; y++) {
            for (let x = x0; x < x0 + n; x++) {
              const i = (y * width + x) * 4;
              if (Math.abs(data[i] - data[i0]) + Math.abs(data[i + 1] - data[i0 + 1]) + Math.abs(data[i + 2] - data[i0 + 2]) > 3) {
                same = false;
                break;
              }
            }
          }
          if (!same) mixed++;
        }
      }
      return mixed / cells;
    },
    [png.toString("base64"), size] as const,
  );
}

const warnings = () => page.evaluate(() => window.draum!.engine.tree!.trace.events.filter((e) => e.kind === "warn").map((e) => (e as { text: string }).text));

/** The dev page's game frame, once its game runs. */
async function devGame(dev: Page) {
  for (let i = 0; i < 100; i++) {
    const f = dev.frames().find((f) => f.url().includes("play.html"));
    if (f && (await f.evaluate(() => (window.draum?.status().tick ?? 0) > 20).catch(() => false))) return f;
    await dev.waitForTimeout(100);
  }
  throw new Error("the dev page's game did not start");
}

describe("material shaders", () => {
  it("move with game time, the same in every run", async () => {
    await startAt("scenes/plane.scene.js", 0);
    const at0 = await shot();
    await startAt("scenes/plane.scene.js", 1);
    const at1 = await shot();
    await startAt("scenes/plane.scene.js", 1);
    const again = await shot();
    expect((await compare(at0, at1)).changed).toBeGreaterThan(0.1);
    expect(await compare(at1, again)).toEqual({ max: 0, changed: 0 });
    const u = await page.evaluate(() => {
      const m = (window.draum!.engine.tree!.find("Water") as unknown as { object: { material: Mat } }).object.material;
      return { type: m.type, time: m.uniforms!.uTime.value, bands: m.uniforms!.uBands.value };
    });
    // the shared time uniform holds game time; bands comes from wave.params.json
    expect(u).toEqual({ type: "ShaderMaterial", time: 1, bands: 8 });
  });

  it("take params over params.json over the defaults, share a material when the values are equal, and rebuild on a new params", async () => {
    await startAt("scenes/params.scene.js", 0.5);
    const r = await page.evaluate(() => {
      const tree = window.draum!.engine.tree!;
      const mat = (n: string) => (tree.find(n) as unknown as { object: { material: Mat } }).object.material;
      const hex = (m: Mat, u: string) => `#${(m.uniforms![u].value as { getHexString(): string }).getHexString()}`;
      const b = tree.find("B") as unknown as { params: Record<string, unknown>; object: { material: Mat } };
      const before = { a: mat("A").uuid, b: mat("B").uuid, c: mat("C").uuid, d: mat("D").uuid, bDeep: hex(mat("B"), "uDeep"), bBands: mat("B").uniforms!.uBands.value };
      b.params = { bands: 3 };
      return { ...before, after: { uuid: b.object.material.uuid, deep: hex(b.object.material, "uDeep"), bands: b.object.material.uniforms!.uBands.value } };
    });
    expect(r.a).toBe(r.c);
    expect(r.a).toBe(r.d);
    expect(r.b).not.toBe(r.a);
    expect(r.bDeep).toBe("#3d0a0a");
    expect(r.bBands).toBe(8);
    // B's own colours are gone with its old params: deep is the default again
    expect(r.after.uuid).not.toBe(r.b);
    expect(r.after).toMatchObject({ deep: "#0a3d62", bands: 3 });
    expect(await warnings()).toContain('shader shaders/wave.shader.js has no param "speeed" (its params: deep, shallow, speed, bands); it is not used');
  });

  it("run update() before every frame, the same every run; one that throws is broken from then on", async () => {
    const pulse = async () => {
      await startAt("scenes/update.scene.js", 0);
      await page.evaluate(() => window.draum!.advance(0.25, { frames: true }));
      return page.evaluate(() => {
        const m = (window.draum!.engine.tree!.find("Pulse") as unknown as { object: { material: { emissiveIntensity: number; userData: { dt: number } } } }).object.material;
        return { intensity: m.emissiveIntensity, dt: m.userData.dt };
      });
    };
    const a = await pulse();
    expect(a.intensity).toBeGreaterThanOrEqual(1);
    expect(a.intensity).toBeLessThan(1.01);
    expect(a.dt).toBeCloseTo(1 / 60, 6);
    expect(await pulse()).toEqual(a);
    expect(await warnings()).toEqual([]);
    await page.evaluate(() => window.draum!.advance(0.35, { frames: true }));
    const r = await page.evaluate(() => {
      const api = window.draum!;
      return { material: (api.engine.tree!.find("BadUpdate") as unknown as { object: { material: Mat } }).object.material.name, errors: api.status().errors.length };
    });
    expect(r).toEqual({ material: "broken-shader", errors: 0 });
    expect(await warnings()).toEqual([
      "shader shaders/badupdate.shader.js is broken: update() threw: the pulse ran out (shaders/badupdate.shader.js:11); it draws as the placeholder (draum check shaders/badupdate.shader.js shows why)",
    ]);
  });

  it("run update() once for each tick, so one that adds up dt shows the same at a game time whichever frames were drawn", async () => {
    const phase = () => page.evaluate(() => (window.draum!.engine.tree!.find("Stripes") as unknown as { object: { material: Mat } }).object.material.uniforms!.uPhase.value as number);
    // one frame, at 1 s
    await startAt("scenes/phase.scene.js", 1);
    const one = await shot();
    const once = await phase();
    // a frame every tick
    await startAt("scenes/phase.scene.js", 0);
    await page.evaluate(() => window.draum!.advance(1, { frames: true }));
    const everyTick = await phase();
    const every = await shot();
    // frames at 0.5 s and at 1 s
    await startAt("scenes/phase.scene.js", 0.5);
    await shot();
    const half = await phase();
    await page.evaluate(() => window.draum!.advanceTo(1));
    const two = await shot();
    expect(half).toBeCloseTo(0.15, 9);
    expect(once).toBeCloseTo(0.3, 9);
    expect(everyTick).toBe(once);
    expect(await phase()).toBe(once);
    expect(await compare(one, every)).toEqual({ max: 0, changed: 0 });
    expect(await compare(one, two)).toEqual({ max: 0, changed: 0 });
  });

  it("get texture params and ctx.texture as game images", async () => {
    await startAt("scenes/textures.scene.js", 0.1);
    await shot();
    const r = await page.evaluate(() => {
      const tree = window.draum!.engine.tree!;
      const of = (n: string) => {
        const m = (tree.find(n) as unknown as { object: { material: { name: string; map?: { name: string; image: unknown } | null; alphaMap?: { name: string } | null } } }).object.material;
        return { material: m.name, map: m.map ? `${m.map.name}${m.map.image ? "" : " (not loaded)"}` : null, alphaMap: m.alphaMap?.name ?? null };
      };
      return Object.fromEntries(["Default", "Stripes", "None", "Grid", "Nope"].map((n) => [n, of(n)]));
    });
    expect(r).toEqual({
      Default: { material: "", map: "textures/checker.png", alphaMap: null },
      Stripes: { material: "", map: "textures/stripes.png", alphaMap: null },
      None: { material: "", map: null, alphaMap: null },
      Grid: { material: "", map: "textures/checker.png", alphaMap: "textures/grid.png" },
      Nope: { material: "broken-shader", map: null, alphaMap: null },
    });
    expect(await warnings()).toEqual([
      'shader shaders/textured.shader.js is broken: param "map": there is no file textures/nope.png in the game folder (images in the game: textures/checker.png, textures/grid.png, textures/stripes.png); it draws as the placeholder (draum check shaders/textured.shader.js shows why)',
    ]);
  });

  it("warn about materials keys that name no part or material of the asset", async () => {
    await startAt("scenes/typo.scene.js", 0.1);
    const got = await warnings();
    expect(got).toHaveLength(2);
    expect(got[0]).toMatch(/^assets\/knight\.asset\.js: materials "stel" name no part or material of the asset \(its parts and materials: /);
    expect(got[1]).toMatch(/^assets\/knight\.asset\.js: materials "helmett" name no part or material of the asset \(its parts and materials: /);
    for (const w of got) for (const n of ["steel", "cloth", "livery", "helmet"]) expect(w).toContain(n);
  });

  it("extend a skinned asset's material and a crowd's, keeping skinning, instancing, lights and shadows", async () => {
    await startAt("scenes/knight.scene.js", 0.5);
    await shot();
    const knight = await page.evaluate(() => {
      const api = window.draum!;
      const r = api.engine.renderer!;
      const gl = r.getContext();
      const parts: { part: string; material: string; type: string; skinned: boolean; source?: string }[] = [];
      for (const name of ["Glowing", "Plain"]) {
        api.engine.tree!.find(name)!.traverse((o: unknown) => {
          const m = o as unknown as { isMesh?: boolean; isSkinnedMesh?: boolean; name: string; material: Mat };
          if (!m.isMesh) return;
          const prog = (r.properties.get(m.material as never) as { currentProgram?: Prog }).currentProgram;
          parts.push({ part: `${name}/${m.name}`, material: m.material.name, type: m.material.type, skinned: !!m.isSkinnedMesh, source: prog && gl.getShaderSource(prog.vertexShader)! + gl.getShaderSource(prog.fragmentShader)! });
        });
      }
      return parts;
    });
    const glowing = knight.filter((p) => p.part.startsWith("Glowing/") && p.material === "steel");
    expect(glowing.length).toBeGreaterThan(3);
    for (const p of glowing) {
      expect(p.type).toBe("MeshStandardMaterial");
      expect(p.skinned).toBe(true);
      for (const s of ["#define USE_SKINNING", "#define USE_SHADOWMAP", "vGlowY", "uniform float uTime"]) expect(p.source).toContain(s);
    }
    // the other parts and the other knight draw as before
    for (const p of knight.filter((p) => p.part.startsWith("Plain/") || p.material !== "steel")) expect(p.source ?? "").not.toContain("vGlowY");

    await startAt("scenes/crowd.scene.js", 0.5);
    await shot();
    const crowd = await page.evaluate(() => {
      const r = window.draum!.engine.renderer!;
      const gl = r.getContext();
      return (r.info.programs as unknown as Prog[]).map((p) => ({ key: p.cacheKey, source: gl.getShaderSource(p.vertexShader)! + gl.getShaderSource(p.fragmentShader)! }));
    });
    // programs stay with the renderer from run to run: the knights' (no instancing) are there too
    const glowProgs = crowd.filter((p) => p.source.includes("vGlowY"));
    for (const p of glowProgs) expect(p.key).toContain("draum:shaders/glow.shader.js");
    const crowdProgs = glowProgs.filter((p) => p.key.includes("#00e5ff"));
    expect(crowdProgs.length).toBeGreaterThan(0);
    for (const p of crowdProgs) {
      for (const s of ["#define USE_INSTANCING_INDIRECT", "#define USE_INSTANCING_SKINNING", "#define USE_SHADOWMAP"]) expect(p.source).toContain(s);
    }
    // the crowd without the shader keeps programs of its own
    expect(crowd.some((p) => p.source.includes("#define USE_INSTANCING_INDIRECT") && !p.source.includes("vGlowY"))).toBe(true);
    expect(await page.evaluate(() => window.draum!.status().errors.length)).toBe(0);
  });
});

describe("screen effects", () => {
  it("leave the frame as it was when they change nothing", async () => {
    await startAt("scenes/identity.scene.js", 0.5);
    const through = await shot();
    const draws = await page.evaluate(() => window.draum!.engine.renderInfo().drawCalls);
    await page.evaluate(() => {
      window.draum!.engine.tree!.find("Identity")!.visible = false;
    });
    const plain = await shot();
    const drawsPlain = await page.evaluate(() => window.draum!.engine.renderInfo().drawCalls);
    // tone mapping and colour space as on the canvas: at most a rounding step apart
    expect((await compare(through, plain)).max).toBeLessThanOrEqual(2);
    expect(draws).toBe(drawsPlain + 1);
  });

  it("run in order", async () => {
    await startAt("scenes/effects.scene.js", 0.5);
    // pixelate (order 0), then the vignette over the blocks: its gradient runs through them
    const vignetteLast = await shot();
    await page.evaluate(() => {
      (window.draum!.engine.tree!.find("Vignette") as unknown as { order: number }).order = -1;
    });
    // the vignette first: pixelate leaves only whole blocks
    const pixelateLast = await shot();
    expect(await mixedCells(pixelateLast, 6)).toBeLessThan(0.01);
    expect(await mixedCells(vignetteLast, 6)).toBeGreaterThan(0.5);
    await page.evaluate(() => {
      const t = window.draum!.engine.tree!;
      t.find("Vignette")!.visible = false;
      t.find("Pixelate")!.visible = false;
    });
    expect(await mixedCells(await shot(), 6)).toBeGreaterThan(0.1);
  });
});

describe("broken shaders", () => {
  it("draw as the placeholder with a warning naming the file, and the game goes on", async () => {
    await startAt("scenes/broken.scene.js", 0);
    await page.evaluate(() => window.draum!.advance(0.2, { frames: true }));
    await shot();
    const r = await page.evaluate(() => {
      const api = window.draum!;
      const tree = api.engine.tree!;
      const names = ["Throws", "WrongType", "BadGlsl", "Missing", "Screen", "Fine"];
      return {
        materials: Object.fromEntries(names.map((n) => [n, (tree.find(n) as unknown as { object: { material: Mat } }).object.material.name])),
        errors: api.status().errors.length,
        shaders: Object.fromEntries(api.info().shaders.map((s) => [s.path, { status: s.status, problems: s.problems.map((p) => `${p.line ?? "-"} ${p.message}`) }])),
      };
    });
    expect(r.materials).toEqual({ Throws: "broken-shader", WrongType: "broken-shader", BadGlsl: "broken-shader", Missing: "broken-shader", Screen: "broken-shader", Fine: "" });
    expect(r.errors).toBe(0);
    expect(r.shaders["shaders/badglsl.shader.js"]).toEqual({ status: "broken", problems: ["15 the fragment GLSL does not compile: 'glowLevel' : undeclared identifier in `vec3 c = vec3(0.5) * glowLevel;`"] });
    expect(r.shaders["shaders/throws.shader.js"]).toEqual({ status: "broken", problems: ["4 the default export threw: no water today"] });
    expect(r.shaders["shaders/missing.shader.js"]).toEqual({ status: "broken", problems: ["- there is no such file in the game folder"] });
    expect(r.shaders["shaders/wave.shader.js"].status).toBe("ok");
    expect(await warnings()).toEqual([
      "shader shaders/throws.shader.js is broken: the default export threw: no water today (shaders/throws.shader.js:4); it draws as the placeholder (draum check shaders/throws.shader.js shows why)",
      "shader shaders/wrongtype.shader.js is broken: a material shader's default export must return a THREE.Material, got Object; it draws as the placeholder (draum check shaders/wrongtype.shader.js shows why)",
      "shader shaders/missing.shader.js is broken: there is no such file in the game folder; it draws as the placeholder (draum check shaders/missing.shader.js shows why)",
      "scenes/broken.scene.js:12:3 Screen uses shaders/vignette.shader.js, a 'screen' shader; a MeshInstance3D needs a 'material' shader (it is a pass over the frame: use it with node(ScreenEffect, { shader })); it draws as the placeholder",
      // drawn off screen once the scene's nodes are made, before a frame
      "shader shaders/badglsl.shader.js is broken: the fragment GLSL does not compile: 'glowLevel' : undeclared identifier in `vec3 c = vec3(0.5) * glowLevel;` (shaders/badglsl.shader.js:15); it draws as the placeholder (draum check shaders/badglsl.shader.js shows why)",
    ]);
  });

  it("that three throws on as it draws them draw as the placeholder, with the cause and its line, and the game goes on", async () => {
    await startAt("scenes/drawthrows.scene.js", 0);
    await page.evaluate(() => window.draum!.advance(0.2, { frames: true }));
    const frame = await shot();
    const r = await page.evaluate(() => {
      const api = window.draum!;
      const tree = api.engine.tree!;
      const names = ["NoValue", "NoLights", "Semicolon", "Fine"];
      return {
        materials: Object.fromEntries(names.map((n) => [n, (tree.find(n) as unknown as { object: { material: Mat } }).object.material.name])),
        tick: api.status().tick,
        errors: api.status().errors.length,
      };
    });
    expect(r).toEqual({ materials: { NoValue: "broken-shader", NoLights: "broken-shader", Semicolon: "broken-shader", Fine: "" }, tick: 12, errors: 0 });
    expect((await warnings()).sort()).toEqual([
      'shader shaders/screenundef.shader.js is broken: uniform "uTint" has value undefined (params: tint; misspelt?) (shaders/screenundef.shader.js:7); it draws as the placeholder (draum check shaders/screenundef.shader.js shows why)',
      "shader shaders/semicolon.shader.js is broken: the fragment GLSL does not compile: '}' : syntax error in `}` (shaders/semicolon.shader.js:23); it draws as the placeholder (draum check shaders/semicolon.shader.js shows why)",
      'shader shaders/undef.shader.js is broken: uniform "uColor" has value undefined (params: color; misspelt?) (shaders/undef.shader.js:10); it draws as the placeholder (draum check shaders/undef.shader.js shows why)',
      "shader shaders/unlit.shader.js is broken: lights: true needs three's light uniforms: make the uniforms with THREE.UniformsUtils.merge([THREE.UniformsLib.lights, { … }]); drawing it threw TypeError: Cannot set properties of undefined (setting 'value') (shaders/unlit.shader.js:8); it draws as the placeholder (draum check shaders/unlit.shader.js shows why)",
    ]);
    // the screen pass draws as its placeholder's checker over the frame
    await page.evaluate(() => {
      window.draum!.engine.tree!.find("Tint")!.visible = false;
    });
    expect((await compare(frame, await shot())).changed).toBeGreaterThan(0.3);
  });

  it("that three throws on do not stop the dev page's game", async () => {
    const dev = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    try {
      await dev.goto(`${server.url}/`);
      const frame = await devGame(dev);
      await frame.evaluate(() => window.draum!.start({ scene: "scenes/drawthrows.scene.js" }));
      await expect.poll(() => frame.evaluate(() => window.draum!.status().tick), { timeout: 10000 }).toBeGreaterThan(30);
      const names = await frame.evaluate(() => ["NoValue", "NoLights"].map((n) => (window.draum!.engine.tree!.find(n) as unknown as { object: { material: Mat } }).object.material.name));
      expect(names).toEqual(["broken-shader", "broken-shader"]);
    } finally {
      await dev.close();
    }
  });

  it("whose GLSL fails on a skinned asset or a crowd draw the placeholder there, and the next run too", async () => {
    for (let run = 0; run < 2; run++) {
      await startAt("scenes/badglow.scene.js", 0.3);
      await shot();
      const r = await page.evaluate(() => {
        const tree = window.draum!.engine.tree!;
        const names = (n: string) => {
          const out = new Set<string>();
          tree.find(n)!.traverse((o: unknown) => {
            const m = o as unknown as { isMesh?: boolean; material: Mat | Mat[] };
            if (m.isMesh) for (const x of [m.material].flat()) out.add(x.name);
          });
          return [...out].sort();
        };
        return { bad: names("Bad"), plain: names("Plain"), crowd: names("BadCrowd") };
      });
      expect(r.bad).toContain("broken-shader");
      expect(r.bad).not.toContain("steel");
      expect(r.plain).toContain("steel");
      expect(r.plain).not.toContain("broken-shader");
      expect(r.crowd).toEqual(["broken-shader"]);
    }
    expect(await warnings()).toEqual([
      "shader shaders/badglow.shader.js is broken: the fragment GLSL does not compile: 'glowColour' : undeclared identifier in `totalEmissiveRadiance += glowColour;` (shaders/badglow.shader.js:9); it draws as the placeholder (draum check shaders/badglow.shader.js shows why)",
    ]);
  });

  it("over the frame show it through a checker", async () => {
    await startAt("scenes/badscreen.scene.js", 0.3);
    const bad = await shot();
    expect(await warnings()).toEqual([
      "shader shaders/badscreen.shader.js is broken: the fragment GLSL does not compile: 'tint' : undeclared identifier in `void main() { gl_FragColor = texture2D(tDiffuse, vUv) * tint; }` (shaders/badscreen.shader.js:9); it draws as the placeholder (draum check shaders/badscreen.shader.js shows why)",
    ]);
    await page.evaluate(() => {
      window.draum!.engine.tree!.find("Bad")!.visible = false;
    });
    expect((await compare(bad, await shot())).changed).toBeGreaterThan(0.3);
  });
});

describe("reloadShader", () => {
  it("swaps a changed shader into the running game in the dev page, without a restart", async () => {
    const dev = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    try {
      await dev.goto(`${server.url}/`);
      const frame = await devGame(dev);
      const water = () =>
        frame.evaluate(() => {
          const m = (window.draum!.engine.tree!.find("Water") as unknown as { object: { material: Mat } }).object.material;
          const w = window as unknown as { mark?: number };
          return { uuid: m.uuid, shallow: `#${(m.uniforms!.uShallow.value as { getHexString(): string }).getHexString()}`, bands: m.uniforms!.uBands.value, tick: window.draum!.status().tick, mark: w.mark };
        });
      await frame.evaluate(() => {
        (window as unknown as { mark: number }).mark = 1;
      });
      const before = await water();
      expect(before).toMatchObject({ shallow: "#3ec1d3", bands: 8, mark: 1 });

      const file = path.join(root, "shaders", "wave.shader.js");
      writeFileSync(file, readFileSync(file, "utf8").replace("'#3ec1d3'", "'#ff2200'"));
      await expect.poll(async () => (await water()).shallow, { timeout: 10000 }).toBe("#ff2200");
      const swapped = await water();
      // the same page and the same run, further on
      expect(swapped.mark).toBe(1);
      expect(swapped.uuid).not.toBe(before.uuid);
      expect(swapped.tick).toBeGreaterThan(before.tick);

      writeFileSync(path.join(root, "shaders", "wave.params.json"), '{ "bands": 12 }\n');
      await expect.poll(async () => (await water()).bands, { timeout: 10000 }).toBe(12);
      expect(await water()).toMatchObject({ shallow: "#ff2200", mark: 1 });
      expect(await dev.locator("body").innerText()).toContain("shaders/wave.shader.js changed: swapped in 1 node");
    } finally {
      await dev.close();
    }
  });

  it("rebuilds an asset's and a crowd's shaded materials", async () => {
    await startAt("scenes/crowd.scene.js", 0.2);
    await shot();
    const r = await page.evaluate(async () => {
      const api = window.draum!;
      const tree = api.engine.tree!;
      const crowd = tree.find("Crowd")!;
      const plain = tree.find("PlainCrowd")!;
      const mats = (n: typeof crowd) => {
        const out: string[] = [];
        n.traverse((o: unknown) => {
          const m = o as unknown as { isMesh?: boolean; material: Mat };
          if (m.isMesh) out.push(m.material.uuid);
        });
        return out;
      };
      const before = { crowd: mats(crowd), plain: mats(plain) };
      const n = await api.reloadShader("shaders/glow.shader.js");
      return { n, before, after: { crowd: mats(crowd), plain: mats(plain) }, tick: api.status().tick };
    });
    expect(r.n).toBe(1);
    expect(r.after.plain).toEqual(r.before.plain);
    expect(r.after.crowd).toHaveLength(r.before.crowd.length);
    for (const [i, u] of r.after.crowd.entries()) expect(u).not.toBe(r.before.crowd[i]);
    expect(r.tick).toBe(12);
  });

  it("gives an extended shader new programs when GLSL in a constant of its module changes, and draws it once a typo there is fixed", async () => {
    const file = path.join(root, "shaders", "rim.shader.js");
    const text = readFileSync(file, "utf8");
    const emit = (glsl: string) => writeFileSync(file, text.replace("totalEmissiveRadiance += vec3(1.0, 0.0, 0.0);", glsl));
    // every part's material, and whether the program it drew with runs and what its fragment GLSL adds
    const parts = () =>
      page.evaluate(() => {
        const api = window.draum!;
        const r = api.engine.renderer!;
        const gl = r.getContext();
        const out: { material: string; runnable: boolean; emits: string }[] = [];
        for (const n of ["Hero", "Horde"]) {
          api.engine.tree!.find(n)!.traverse((o: unknown) => {
            const m = o as { isMesh?: boolean; material: Mat };
            if (!m.isMesh) return;
            const prog = (r.properties.get(m.material as never) as { currentProgram?: Prog & { diagnostics?: { runnable: boolean } } }).currentProgram;
            const fragment = prog ? gl.getShaderSource(prog.fragmentShader)! : "";
            out.push({ material: m.material.name, runnable: prog?.diagnostics?.runnable !== false, emits: /totalEmissiveRadiance \+= (.*);/.exec(fragment)?.[1] ?? "" });
          });
        }
        return out;
      });
    const reload = () => page.evaluate(() => window.draum!.reloadShader("shaders/rim.shader.js"));
    const hidden = async () => {
      await page.evaluate(() => {
        for (const n of ["Hero", "Horde"]) window.draum!.engine.tree!.find(n)!.visible = false;
      });
      const png = await shot();
      await page.evaluate(() => {
        for (const n of ["Hero", "Horde"]) window.draum!.engine.tree!.find(n)!.visible = true;
      });
      return png;
    };
    try {
      await startAt("scenes/rim.scene.js", 0.2);
      await shot();
      const red = await parts();
      expect(red.length).toBeGreaterThan(20);
      for (const p of red) expect(p).toMatchObject({ runnable: true, emits: "vec3(1.0, 0.0, 0.0)" });

      emit("totalEmissiveRadiance += vec3(0.0, 1.0, 0.0);");
      expect(await reload()).toBe(2);
      await shot();
      for (const p of await parts()) expect(p).toMatchObject({ runnable: true, emits: "vec3(0.0, 1.0, 0.0)" });

      emit("totalEmissiveRadiance += rimColour;");
      expect(await reload()).toBe(2);
      await shot();
      expect(new Set((await parts()).map((p) => p.material))).toEqual(new Set(["broken-shader"]));
      expect(await warnings()).toContain(
        "shader shaders/rim.shader.js is broken: the fragment GLSL does not compile: 'rimColour' : undeclared identifier in `totalEmissiveRadiance += rimColour;` (shaders/rim.shader.js:4); it draws as the placeholder (draum check shaders/rim.shader.js shows why)",
      );

      emit("totalEmissiveRadiance += vec3(0.0, 0.0, 1.0);");
      expect(await reload()).toBe(2);
      const fixed = await shot();
      const after = await parts();
      expect(after.map((p) => p.material)).not.toContain("broken-shader");
      for (const p of after) expect(p).toMatchObject({ runnable: true, emits: "vec3(0.0, 0.0, 1.0)" });
      expect(await page.evaluate(() => window.draum!.info().shaders.find((s) => s.path === "shaders/rim.shader.js")!.status)).toBe("ok");
      // the knights are drawn, not only their shadows
      expect((await compare(fixed, await hidden())).changed).toBeGreaterThan(0.03);
    } finally {
      writeFileSync(file, text);
    }
  });

  it("draws a shader whose GLSL was fixed instead of the placeholder, on an asset and a crowd", async () => {
    const file = path.join(root, "shaders", "badglow.shader.js");
    const text = readFileSync(file, "utf8");
    try {
      await startAt("scenes/badglow.scene.js", 0.2);
      await shot();
      const names = () =>
        page.evaluate(() => {
          const tree = window.draum!.engine.tree!;
          const of = (n: string) => {
            const out = new Set<string>();
            tree.find(n)!.traverse((o: unknown) => {
              const m = o as { isMesh?: boolean; material: Mat | Mat[] };
              if (m.isMesh) for (const x of [m.material].flat()) out.add(x.name);
            });
            return [...out].sort();
          };
          return { bad: of("Bad"), crowd: of("BadCrowd") };
        });
      expect((await names()).crowd).toEqual(["broken-shader"]);
      writeFileSync(file, text.replace("totalEmissiveRadiance += glowColour;", "totalEmissiveRadiance += vec3(0.0);"));
      expect(await page.evaluate(() => window.draum!.reloadShader("shaders/badglow.shader.js"))).toBe(2);
      await shot();
      const fixed = await names();
      expect(fixed.bad).toContain("steel");
      expect(fixed.bad).not.toContain("broken-shader");
      expect(fixed.crowd).toEqual(["cloth", "livery", "steel"]);
      expect(await page.evaluate(() => window.draum!.info().shaders.find((s) => s.path === "shaders/badglow.shader.js")!.status)).toBe("ok");
    } finally {
      writeFileSync(file, text);
    }
  });
});
