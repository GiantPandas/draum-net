import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runJob, type Job } from "../src/node/jobs.ts";
import { PKG_ROOT } from "../src/node/paths.ts";
import { startServer, type Running } from "../src/node/server.ts";

/**
 * The shader tools an agent reads: `draum check` listing every shader, `draum check shaders/x.shader.js` in full,
 * and `draum see shaders/x.shader.js` drawing one. The fixture is test/fixtures/shaders.
 */

const run = promisify(execFile);
const CLI = path.join(PKG_ROOT, "bin", "draum.js");

let root: string;
let server: Running;
type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;
const job = (j: JobInput) => runJob({ renderer: server.renderer, root }, { cwd: root, ...j } as Job);

/** PNG width and height from its header. */
function pngSize(file: string): [number, number] {
  const b = readFileSync(file);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

beforeAll(async () => {
  if (!existsSync(path.join(PKG_ROOT, "dist", "lib", "page.js"))) throw new Error("build the engine first: npm run build");
  root = mkdtempSync(path.join(tmpdir(), "draum-shader-tools-"));
  cpSync(path.join(PKG_ROOT, "test", "fixtures", "shaders"), root, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) });
  server = await startServer({ root });
});

afterAll(async () => {
  await server?.close();
});

describe("draum check lists shaders", () => {
  it("gives each shader its status, kind, name, the scenes that use it and its first problem", async () => {
    const r = await job({ kind: "check", seconds: 0.5 });
    expect(r.ok).toBe(false);
    expect(r.text).toContain("\nshaders:\n");
    expect(r.text).toMatch(/\n {2}ok {5}shaders\/glow\.shader\.js {2}material "Glow band" {2}used in scenes\/crowd\.scene\.js, scenes\/effects\.scene\.js/);
    expect(r.text).toMatch(/\n {2}ok {5}shaders\/pixelate\.shader\.js {2}screen "Pixelate" {2}used in scenes\/effects\.scene\.js\n/);
    // GLSL that does not compile: the line in the .shader.js file, and the GLSL message
    expect(r.text).toMatch(/\n {2}broken shaders\/badglsl\.shader\.js .*\n {9}error: shaders\/badglsl\.shader\.js:15: the fragment GLSL does not compile: 'glowLevel' : undeclared identifier/);
    // the default export throws: where
    expect(r.text).toMatch(/\n {2}broken shaders\/throws\.shader\.js .*\n {9}error: shaders\/throws\.shader\.js:4:9: the default export threw: no water today\n/);
    // fine at its defaults, throws at a param's max
    expect(r.text).toMatch(/\n {2}broken shaders\/rings\.shader\.js {2}material "Rings" {2}not used by a scene\n {9}error: shaders\/rings\.shader\.js:11:27: with rings = 12 \(its max\): the default export threw: at most 10 rings, got 12\n/);
    expect(r.text).toMatch(/\n {2}warn {3}shaders\/nan\.shader\.js .*\n {9}warning: the preview has NaN pixels/);
    expect(r.text).toMatch(/\n {2}warn {3}shaders\/invisible\.shader\.js .*\n {9}warning: the preview draws nothing/);
    expect(r.text).toMatch(/\n {2}warn {3}shaders\/wave\.shader\.js .*\n.*"speeed".*\n {9}\(3 more: draum check shaders\/wave\.shader\.js\)\n/);
    // three throws drawing it: the likely cause and its line
    expect(r.text).toMatch(/\n {2}broken shaders\/undef\.shader\.js .*\n {9}error: shaders\/undef\.shader\.js:10: uniform "uColor" has value undefined \(params: color; misspelt\?\)\n/);
    expect(r.text).toMatch(/\n {2}broken shaders\/unlit\.shader\.js .*\n {9}error: shaders\/unlit\.shader\.js:8: lights: true needs three's light uniforms: make the uniforms with THREE\.UniformsUtils\.merge/);
    expect(r.text).toMatch(/\n {2}broken shaders\/screenundef\.shader\.js .*\n {9}error: shaders\/screenundef\.shader\.js:7: uniform "uTint" has value undefined/);
    // the fragment's closing brace, not the vertex shader's
    expect(r.text).toMatch(/\n {2}broken shaders\/semicolon\.shader\.js .*\n {9}error: shaders\/semicolon\.shader\.js:23: the fragment GLSL does not compile: '\}' : syntax error/);
    expect(r.text).toMatch(/\n {2}ok {5}shaders\/phase\.shader\.js /);
    expect(r.text).toMatch(/\n {2}ok {5}shaders\/rim\.shader\.js /);
    // a screen shader on a MeshInstance3D is a broken use
    expect(r.text).toMatch(/\n {2}broken shaders\/vignette\.shader\.js .*\n {9}error: scenes\/broken\.scene\.js:12:3 Screen uses shaders\/vignette\.shader\.js, a 'screen' shader; a MeshInstance3D needs a 'material' shader\n/);
    expect(r.text).toContain("not ok: 14 broken shaders");
  });
});

describe("draum check shaders/x.shader.js", () => {
  it("gives params with values and where they come from, uniforms, programs, uses and problems", async () => {
    const r = await job({ kind: "check", shader: "shaders/wave.shader.js" });
    expect(r.ok).toBe(true);
    const lines = r.text.split("\n");
    expect(lines.slice(0, 7)).toEqual([
      'shaders/wave.shader.js: material "Wave" [test]',
      "status: warn",
      "params: (bands from wave.params.json)",
      "  deep     color          #0a3d62",
      "  shallow  color          #3ec1d3",
      "  speed    number 0 to 5  1",
      "  bands    int 1 to 32    8  (default 6)",
    ]);
    expect(r.text).toContain("\nuniforms: uTime float (game time), uDeep vec3, uShallow vec3, uSpeed float, uBands float\n");
    expect(r.text).toMatch(/\n {2}on a sphere: vertex \d+\.\d KB, fragment \d+\.\d KB\n/);
    expect(r.text).toMatch(/\n {2}on scenes\/skinwarn\.scene\.js:8:5 Waved \(Walker: Asset\), 19 skinned parts: vertex/);
    expect(r.text).toMatch(/\nbuilds: defaults ok, speed 0 \(min\) ok, speed 5 \(max\) ok, bands 1 \(min\) ok, bands 32 \(max\) ok, as scenes\/broken\.scene\.js:13:3 Fine \(MeshInstance3D\) ok/);
    expect(r.text).toContain('\n  scenes/params.scene.js:11:3 B (MeshInstance3D)  params {"deep":"#3d0a0a","shallow":"#ffcc33"}\n');
    expect(r.text).toMatch(/\npreview: drew \d+% of the frame on a sphere at 1 s, no NaN pixels/);
  });

  it("warns when a ShaderMaterial goes on skinned or instanced parts it does not skin or instance", async () => {
    const r = await job({ kind: "check", shader: "shaders/wave.shader.js" });
    expect(r.text).toMatch(/warning: scenes\/skinwarn\.scene\.js:8:5 Waved \(Walker: Asset\): assets\/knight\.asset\.js's parts breastplate, .* and 14 more are skinned; this ShaderMaterial does not skin, so they will not animate: extend ctx\.base/);
    expect(r.text).toMatch(/warning: scenes\/skinwarn\.scene\.js:9:5 WavedCrowd \(Crowd: MultiMesh3D\): MultiMesh3D draws .* instanced; this ShaderMaterial does not instance, so every instance draws in one place/);
    // an extended base skins and instances: no warning on the same knight and crowd
    const glow = await job({ kind: "check", shader: "shaders/glow.shader.js" });
    expect(glow.text).toContain("\nstatus: ok\n");
    expect(glow.text).toMatch(/on scenes\/crowd\.scene\.js:7:5 Crowd \(Crowd: MultiMesh3D\), 23 skinned, instanced parts: vertex/);
    expect(glow.text).toContain("\nproblems: none");
  });

  it("a shader three throws on as it draws it is broken, and the check goes on", async () => {
    const r = await job({ kind: "check", shader: "shaders/undef.shader.js" });
    expect(r.ok).toBe(false);
    expect(r.text).toContain("\nstatus: broken\n");
    expect(r.text).toContain("\nbuilds: defaults broken, as scenes/drawthrows.scene.js:8:3 NoValue (MeshInstance3D) broken\n");
    expect(r.text).toContain(
      '\n  - error: shaders/undef.shader.js:10: uniform "uColor" has value undefined (params: color; misspelt?)',
    );
    const see = await job({ kind: "see", shader: "shaders/undef.shader.js", out: "shots/undef.png" });
    expect(see.ok).toBe(false);
    expect(see.text).toContain('shaders/undef.shader.js · material "No value" · on a sphere · status broken');
    expect(existsSync(path.join(root, "shots", "undef.png"))).toBe(true);
  });

  it("names the param value a build broke at, and screen shaders list the frame they read", async () => {
    const rings = await job({ kind: "check", shader: "shaders/rings.shader.js" });
    expect(rings.ok).toBe(false);
    expect(rings.text).toContain("\nbuilds: defaults ok, rings 1 (min) ok, rings 12 (max) broken\n");
    const vignette = await job({ kind: "check", shader: "shaders/vignette.shader.js" });
    expect(vignette.text).toContain("\nuniforms: tDiffuse sampler2D (the frame so far), uStrength float, uRadius float\n");
    expect(vignette.text).toContain("\n  on the test scene: vertex");
    expect(vignette.text).toContain("\nstatus: broken\n");
    expect(vignette.text).toContain("\n  - error: scenes/broken.scene.js:12:3 Screen uses shaders/vignette.shader.js, a 'screen' shader; a MeshInstance3D needs a 'material' shader");
  });

  it("a file that does not parse gives the static problem alone, and stops the full check as any script does", async () => {
    const file = path.join(root, "shaders", "typo.shader.js");
    writeFileSync(file, "export const shader = { format: 1, kind: 'material', name: 'Typo' };\nexport default function (p) {\n  return { ;\n}\n");
    try {
      const r = await job({ kind: "check", shader: "shaders/typo.shader.js" });
      expect(r.ok).toBe(false);
      expect(r.text).toBe("shaders/typo.shader.js\nstatus: broken\nproblems:\n  - error: shaders/typo.shader.js:3:12: Unexpected token");
      const all = await job({ kind: "check", seconds: 0.5 });
      expect(all.text).toContain("  error  shaders/typo.shader.js:3:12  Unexpected token");
    } finally {
      rmSync(file);
    }
  });
});

describe("draum see on a scene", () => {
  it("lists the warnings, as run does: why a shader draws as the placeholder, and where", async () => {
    const r = await job({ kind: "see", scene: "scenes/drawthrows.scene.js", at: [0.5], out: "shots/drawthrows.png" });
    expect(r.text).toContain("\nwarnings (4):\n");
    // found as the scene starts, before the frame is drawn
    expect(r.text).toContain("     0.00 s  shader shaders/semicolon.shader.js is broken: the fragment GLSL does not compile: '}' : syntax error in `}` (shaders/semicolon.shader.js:23)");
    expect(r.text).toContain('shader shaders/undef.shader.js is broken: uniform "uColor" has value undefined');
    expect(r.text).toContain("(shaders/unlit.shader.js:8)");
    expect(r.text).toContain("(shaders/screenundef.shader.js:7)");
  });
});

describe("draum see a shader at several times", () => {
  it("draws a shader whose update() adds up dt the same at a time whichever times are drawn", async () => {
    await job({ kind: "see", shader: "shaders/phase.shader.js", mesh: "plane", at: [0.1, 1], out: "shots/phase-a.png" });
    await job({ kind: "see", shader: "shaders/phase.shader.js", mesh: "plane", at: [0.9, 1], out: "shots/phase-b.png" });
    await job({ kind: "see", shader: "shaders/phase.shader.js", mesh: "plane", at: [1], scale: 0.5, out: "shots/phase-c.png" });
    const png = (f: string) => readFileSync(path.join(root, "shots", f));
    expect(png("phase-a.png").equals(png("phase-b.png"))).toBe(false);
    // the frame at 1 s of each strip, and the one frame at 1 s: the same pixels
    const cells = await server.renderer.session(async (page) =>
      page.evaluate(
        async (files) => {
          const data = async (b64: string) => {
            const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
            const c = new OffscreenCanvas(bmp.width, bmp.height);
            const g = c.getContext("2d")!;
            g.drawImage(bmp, 0, 0);
            return g;
          };
          const [a, b, c] = await Promise.all(files.map(data));
          // the strip: 6 px padding, frames 320×180 side by side
          const cell = (g: OffscreenCanvasRenderingContext2D) => Array.from(g.getImageData(6 + 320 + 6, 6, 320, 180).data);
          const one = Array.from(c.getImageData(0, 0, 320, 180).data);
          const same = (x: number[], y: number[]) => x.every((v, i) => v === y[i]);
          return { ab: same(cell(a), cell(b)), ac: same(cell(a), one) };
        },
        ["phase-a.png", "phase-b.png", "phase-c.png"].map((f) => png(f).toString("base64")),
      ),
    );
    expect(cells).toEqual({ ab: true, ac: true });
  });
});

describe("draum see shaders/x.shader.js", () => {
  it("draws a material on a mesh at the times asked, the same each run", async () => {
    const r = await job({ kind: "see", shader: "shaders/wave.shader.js", at: [0, 1, 2], mesh: "plane", out: "shots/wave.png" });
    expect(r.ok).toBe(true);
    expect(r.text.split("\n")[0]).toBe('shaders/wave.shader.js · material "Wave" · on a plane · status ok');
    expect(r.text).toContain("\nparams: deep=#0a3d62 shallow=#3ec1d3 speed=1 bands=8 (bands from params.json)\n");
    expect(r.text).toContain("3 frames at 0, 1, 2 s → shots/wave.png (320×180 each)");
    const [w] = pngSize(path.join(root, "shots", "wave.png"));
    expect(w).toBeGreaterThan(3 * 320);
    // time moves the bands; the same time draws the same picture
    await job({ kind: "see", shader: "shaders/wave.shader.js", at: [0], out: "shots/t0.png" });
    await job({ kind: "see", shader: "shaders/wave.shader.js", at: [1], out: "shots/t1.png" });
    await job({ kind: "see", shader: "shaders/wave.shader.js", at: [1], out: "shots/t1b.png" });
    const png = (f: string) => readFileSync(path.join(root, "shots", f));
    expect(png("t0.png").equals(png("t1.png"))).toBe(false);
    expect(png("t1.png").equals(png("t1b.png"))).toBe(true);
    expect(pngSize(path.join(root, "shots", "t0.png"))).toEqual([640, 360]);
  });

  it("takes params, says which it does not know, and draws a broken build as the placeholder", async () => {
    const r = await job({ kind: "see", shader: "shaders/rings.shader.js", mesh: "knot", params: { rings: 12, colour: "#fff" }, out: "shots/rings.png" });
    expect(r.ok).toBe(false);
    expect(r.text).toContain('shaders/rings.shader.js · material "Rings" · on a torus knot · status broken');
    expect(r.text).toContain("\nparams: rings=12 color=#e0b040 (rings from --params)\n");
    expect(r.text).toContain("  - error: shaders/rings.shader.js:11:27: the default export threw: at most 10 rings, got 12");
    expect(r.text).toContain('--params: the shader has no "colour" (its params: rings, color)');
    expect(existsSync(path.join(root, "shots", "rings.png"))).toBe(true);
  });

  it("plays an asset's first clip under the shader, and draws a screen shader over the test scene", async () => {
    const knight = await job({ kind: "see", shader: "shaders/glow.shader.js", mesh: "assets/knight.asset.js", out: "shots/knight.png" });
    expect(knight.ok).toBe(true);
    expect(knight.text).toContain(" · on assets/knight.asset.js, clip idle · status ok");
    const screen = await job({ kind: "see", shader: "shaders/vignette.shader.js", out: "shots/vignette.png" });
    expect(screen.ok).toBe(true);
    expect(screen.text).toContain('shaders/vignette.shader.js · screen "Vignette" · on the test scene · status ok');
    expect(pngSize(path.join(root, "shots", "vignette.png"))).toEqual([640, 360]);
  });

  it("flags NaN pixels and a preview that draws nothing", async () => {
    const nan = await job({ kind: "see", shader: "shaders/nan.shader.js", out: "shots/nan.png" });
    expect(nan.ok).toBe(true);
    expect(nan.text).toMatch(/warning: the preview has NaN pixels \(\d+\.\d% of it\)/);
    const none = await job({ kind: "see", shader: "shaders/invisible.shader.js", out: "shots/none.png" });
    expect(none.text).toContain("warning: the preview draws nothing");
  });

  it("the CLI checks --mesh and --params before it starts", async () => {
    const fails = async (args: string[]) => {
      const e = (await run(process.execPath, [CLI, ...args], { cwd: root }).catch((x: unknown) => x)) as { code: number; stderr: string };
      expect(e.code).toBeGreaterThan(0);
      return e.stderr;
    };
    expect(await fails(["see", "shaders/wave.shader.js", "--mesh", "cone"])).toContain("--mesh takes sphere, plane, box, knot or an asset file");
    expect(await fails(["see", "shaders/wave.shader.js", "--mesh", "assets/none.asset.js"])).toContain("no such asset file");
    expect(await fails(["see", "shaders/wave.shader.js", "--params", "[1]"])).toContain("--params takes a JSON object");
    expect(await fails(["see", "scenes/plane.scene.js", "--mesh", "box"])).toContain("--mesh and --params are for a shader file");
  });
});
