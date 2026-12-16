import { NodeIO } from "@gltf-transform/core";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runJob, runManifest, type Job, type JobContext, type JobInput } from "../src/node/jobs.js";
import { startServer, type Running } from "../src/node/server.js";

const REPO = path.resolve(import.meta.dirname, "..");
const ISO = { name: "iso", az: 45, el: 30, ortho: false };
const FRONT = { name: "front", az: 0, el: 0, ortho: true };

const BARREL = `import * as THREE from 'three';
import { canvasTexture } from 'skap/kit';
export const asset = { format: 1, type: 'prop', name: 'Barrel', tags: ['test'], budget: { triangles: 2000, materials: 1, texture: 256 }, lods: [0.5] };
export const params = { height: { type: 'number', default: 0.8, min: 0.4, max: 1.2 } };
export default function build({ height }) {
  const map = canvasTexture(128, (ctx, s) => { ctx.fillStyle = '#8a5a30'; ctx.fillRect(0, 0, s, s); ctx.fillStyle = '#333'; ctx.fillRect(0, s / 4, s, 8); });
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, height, 32, 12), new THREE.MeshStandardMaterial({ map }));
  mesh.name = 'barrel';
  mesh.position.y = height / 2;
  const root = new THREE.Group();
  root.add(mesh);
  return root;
}
export const clips = { wobble: { duration: 1, loop: true, animate(root, t) { root.getObjectByName('barrel').rotation.z = 0.2 * Math.sin(t * Math.PI * 2); } } };
`;

const ARM = `import * as THREE from 'three';
import { skeleton, skin } from 'skap/kit';
export const asset = { format: 1, type: 'creature', name: 'Arm' };
export default function build() {
  const rig = skeleton({ name: 'base', at: [0, 0, 0], children: [{ name: 'elbow', at: [0, 0.5, 0], tail: [0, 1, 0] }] });
  const g = new THREE.CylinderGeometry(0.08, 0.08, 1, 12, 20);
  g.translate(0, 0.5, 0);
  const mesh = skin(g, rig, { material: new THREE.MeshStandardMaterial({ color: '#e8a86a' }) });
  mesh.name = 'tube';
  return mesh;
}
export const clips = { bend: { duration: 1, animate(root, t) { root.getObjectByName('elbow').rotation.z = 1.4 * t; } } };
`;

const BROKEN = `import * as THREE from 'three';
export const asset = { format: 1, type: 'prop', name: 'Broken' };
export default function build() { throw new Error('no geometry yet'); }
`;

let root: string;
let server: Running;
let ctx: JobContext;
const job = (entry: string, j: JobInput) => runJob(ctx, { ...j, entry, cwd: root } as Job);

beforeAll(async () => {
  root = mkdtempSync(path.join(os.tmpdir(), "skap-cli-"));
  writeFileSync(path.join(root, "barrel.asset.js"), BARREL);
  writeFileSync(path.join(root, "arm.asset.js"), ARM);
  copyFileSync(path.join(REPO, "examples/cad/gears.asset.js"), path.join(root, "gears.asset.js"));
  // The module export is imported from here, so three resolves.
  symlinkSync(path.join(REPO, "node_modules"), path.join(root, "node_modules"));
  server = await startServer({ root });
  ctx = { renderer: server.renderer, root, nextGen: server.nextGen };
});

afterAll(async () => {
  await server?.close();
});

const isPng = (file: string) => readFileSync(file).subarray(1, 4).toString() === "PNG";

describe("render", () => {
  it("writes a PNG and reports size, triangles and status", async () => {
    const r = await job("barrel.asset.js", { kind: "render", views: [FRONT, ISO], mode: "shaded", size: 256 });
    expect(r.ok, r.text).toBe(true);
    const out = r.text.match(/→ (\S+\.png)/)![1];
    expect(isPng(path.resolve(root, out))).toBe(true);
    expect(r.text).toMatch(/prop "Barrel": 60\.0 × 80\.0 × 60\.0 cm/);
    expect(r.text).toMatch(/status: ok/);
  });

  it("renders a clip pose, a LOD and the UV checker", async () => {
    const r = await job("barrel.asset.js", { kind: "render", views: [ISO], mode: "uv", size: 128, clip: "wobble", t: 0.25, lod: 1 });
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/uv, wobble at 0\.25 s, LOD1/);
    expect(r.text).toMatch(/LOD1: [\d,]+\)/);
  });

  it("refuses a clip the asset does not have", async () => {
    const r = await job("barrel.asset.js", { kind: "render", views: [ISO], mode: "shaded", size: 128, clip: "open" });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/wobble/);
  });
});

describe("check", () => {
  it("reports totals against the budget, LODs and clips", async () => {
    const r = await job("barrel.asset.js", { kind: "check" });
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/status: ok/);
    expect(r.text).toMatch(/budget/i);
    expect(r.text).toMatch(/LOD1/);
    expect(r.text).toMatch(/wobble/);
  });

  it("goes to warn when over budget, with the reason", async () => {
    const r = await job("barrel.asset.js", { kind: "check", params: { height: 0.8 } });
    expect(r.ok).toBe(true);
    writeFileSync(path.join(root, "tight.asset.js"), BARREL.replace("triangles: 2000", "triangles: 100").replace("name: 'Barrel'", "name: 'Tight'"));
    const t = await job("tight.asset.js", { kind: "check" });
    expect(t.text).toMatch(/status: warn/);
    expect(t.text).toMatch(/over budget: triangles [\d,]+ > 100/);
  });

  it("says broken with the file and line of a build that throws", async () => {
    writeFileSync(path.join(root, "broken.asset.js"), BROKEN);
    const r = await job("broken.asset.js", { kind: "check" });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/^status: broken\nerror in broken\.asset\.js:3:\d+: no geometry yet/);
  });
});

describe("export", () => {
  it("writes a GLB with the clip, the texture and LOD meshes", async () => {
    const r = await job("barrel.asset.js", { kind: "export", format: "glb" });
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/clips wobble, 1 texture\(s\) embedded/);
    const doc = await new NodeIO().readBinary(readFileSync(path.join(root, "exports/barrel.glb")));
    const g = doc.getRoot();
    expect(g.listAnimations().map((a) => a.getName())).toEqual(["wobble"]);
    expect(g.listTextures()).toHaveLength(1);
    const names = g.listNodes().map((n) => n.getName());
    expect(names).toEqual(expect.arrayContaining(["barrel", "barrel_LOD0", "barrel_LOD1"]));
    const tris = (name: string) => {
      const prim = g.listNodes().find((n) => n.getName() === name)!.getMesh()!.listPrimitives()[0];
      return prim.getIndices()!.getCount() / 3;
    };
    expect(tris("barrel_LOD1")).toBeLessThan(tris("barrel_LOD0") * 0.7);
    // The asset's header travels with it.
    expect(g.listScenes()[0].listChildren()[0].getExtras()).toMatchObject({ skap: { type: "prop", name: "Barrel" } });
  });

  it("writes a skinned GLB with its clip", async () => {
    const r = await job("arm.asset.js", { kind: "export", format: "glb" });
    expect(r.ok, r.text).toBe(true);
    const doc = await new NodeIO().readBinary(readFileSync(path.join(root, "exports/arm.glb")));
    expect(doc.getRoot().listSkins()).toHaveLength(1);
    expect(doc.getRoot().listSkins()[0].listJoints().map((j) => j.getName())).toEqual(["base", "elbow"]);
    expect(doc.getRoot().listAnimations().map((a) => a.getName())).toEqual(["bend"]);
  });

  it("writes a watertight STL in millimetres for a manifold part", async () => {
    const r = await job("gears.asset.js", { kind: "export", format: "stl" });
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/mm, Z up/);
    expect(r.text).toMatch(/watertight: all \d+ mesh\(es\)/);
  });

  it("bundles a module a plain three.js project can import", async () => {
    const r = await job("arm.asset.js", { kind: "export", format: "module" });
    expect(r.ok, r.text).toBe(true);
    const file = path.join(root, "exports/arm.module.js");
    expect(readFileSync(path.join(root, "exports/arm.module.d.ts"), "utf8")).toMatch(/export type Clip = "bend";/);
    const mod = await import(pathToFileURL(file).href);
    expect(mod.asset).toMatchObject({ type: "creature", name: "Arm" });
    const a = await mod.create();
    expect(a.status).toBe("ok");
    a.pose("bend", 1);
    expect(a.root.getObjectByName("elbow").rotation.z).toBeCloseTo(1.4);
    expect(a.bake().map((c: { name: string }) => c.name)).toEqual(["bend"]);
    const safe = await mod.createSafe();
    expect(safe.status).toBe("ok");
  });
});

describe("animate", () => {
  it("draws a contact sheet of a clip", async () => {
    const r = await job("arm.asset.js", { kind: "animate", view: ISO, frames: 4, mode: "shaded", size: 128, bones: true });
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/clip "bend" .* \(4 frames over 1 s, iso\)/);
    expect(isPng(path.join(root, ".skap/renders/arm-bend.png"))).toBe(true);
  });
});

describe("manifest", () => {
  it("lists every asset with status, hash and thumbnail", async () => {
    const r = await runManifest(ctx, { cwd: root, thumbs: true, size: 96 });
    expect(r.ok).toBe(false); // broken.asset.js
    const byPath = Object.fromEntries(r.manifest.assets.map((a) => [a.path, a]));
    expect(byPath["barrel.asset.js"]).toMatchObject({ status: "ok", type: "prop", name: "Barrel", clips: [{ name: "wobble" }], thumbnail: "thumbs/barrel.png" });
    expect(byPath["tight.asset.js"].status).toBe("warn");
    expect(byPath["broken.asset.js"]).toMatchObject({ status: "broken", problems: [{ level: "error", message: "no geometry yet", line: 3 }] });
    expect(byPath["arm.asset.js"].hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(isPng(path.join(root, "thumbs/barrel.png"))).toBe(true);
    expect(existsSync(path.join(root, "thumbs/broken.png"))).toBe(false);
    const written = JSON.parse(readFileSync(path.join(root, "assets.manifest.json"), "utf8"));
    expect(written.assets).toHaveLength(5);
  });
});
