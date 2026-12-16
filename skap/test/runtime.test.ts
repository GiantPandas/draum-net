import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { skeleton, skin, skinParts } from "../src/kit/index.js";
import { AssetError, hashSources, load, loadSafe, validate } from "../src/runtime/index.js";

/** A chest-like asset: a body, a lid on a hinge, an `open` clip. */
const chest = {
  asset: { format: 1, type: "prop", name: "Chest", units: "cm" },
  params: { width: { type: "number", default: 90, min: 40, max: 200 } },
  default({ width }: { width: number }) {
    const root = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(width, 50, 50));
    body.name = "body";
    body.position.y = 25;
    const hinge = new THREE.Group();
    hinge.name = "lid-hinge";
    hinge.position.set(0, 50, -25);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(width, 10, 50));
    lid.name = "lid";
    lid.position.set(0, 5, 25);
    hinge.add(lid);
    root.add(body, hinge);
    return root;
  },
  clips: {
    open: { duration: 1, animate: (root: THREE.Object3D, t: number) => void (root.getObjectByName("lid-hinge")!.rotation.x = -1.5 * t) },
  },
};

describe("load", () => {
  it("builds with clamped params, in metres", async () => {
    const a = await load(chest, { width: 500 });
    expect(a.status).toBe("ok");
    expect(a.values).toEqual({ width: 200 });
    const size = new THREE.Box3().setFromObject(a.root).getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(2, 5);
    expect(size.y).toBeCloseTo(0.6, 5);
    expect(a.clips).toEqual([{ name: "open", duration: 1, fps: 30, loop: false }]);
  });

  it("poses a clip from the rest pose every time", async () => {
    const a = await load(chest);
    const hinge = a.root.getObjectByName("lid-hinge")!;
    a.pose("open", 1);
    expect(hinge.rotation.x).toBeCloseTo(-1.5);
    a.pose("open", 0.5);
    expect(hinge.rotation.x).toBeCloseTo(-0.75);
    a.pose(null);
    expect(hinge.rotation.x).toBeCloseTo(0);
    expect(() => a.pose("close")).toThrow(/no clip "close"; clips: open/);
  });

  it("bakes clips into keyframes for an AnimationMixer", async () => {
    const a = await load(chest);
    const [clip] = a.bake();
    expect(clip.name).toBe("open");
    expect(clip.tracks.map((t) => t.name)).toEqual([`${a.root.getObjectByName("lid-hinge")!.uuid}.quaternion`]);
    expect(clip.tracks[0].times.length).toBe(31);
    const mixer = new THREE.AnimationMixer(a.root);
    mixer.clipAction(clip).play();
    mixer.setTime(0.5);
    expect(a.root.getObjectByName("lid-hinge")!.rotation.x).toBeCloseTo(-0.75, 3);
  });

  it("rebuilds with other values", async () => {
    const a = await load(chest);
    const b = await a.rebuild({ width: 60 });
    expect(b.values.width).toBe(60);
    expect(b.root).not.toBe(a.root);
  });

  it("throws an AssetError for a broken asset", async () => {
    const throws = { ...chest, default: () => { throw new Error("no wood"); } };
    await expect(load(throws)).rejects.toMatchObject({ name: "AssetError", problems: [{ level: "error", message: "build() threw: no wood" }] });
    await expect(load({ ...chest, asset: undefined })).rejects.toBeInstanceOf(AssetError);
    await expect(load({ ...chest, default: () => 42 })).rejects.toThrow(/must return a THREE.Object3D/);
  });
});

describe("loadSafe", () => {
  it("returns a placeholder instead of throwing", async () => {
    const r = await loadSafe({ ...chest, default: () => { throw new Error("no wood"); } });
    expect(r.status).toBe("broken");
    expect(r.asset).toBeNull();
    expect(r.root.name).toBe("broken-asset");
    expect(new THREE.Box3().setFromObject(r.root).min.y).toBeCloseTo(0);
  });

  it("catches import errors when given a function", async () => {
    const r = await loadSafe(() => import("./fixtures/does-not-exist.asset.js" as string));
    expect(r.status).toBe("broken");
    expect(r.problems[0].message).toMatch(/^the asset did not import/);
  });

  it("passes a good asset through", async () => {
    const r = await loadSafe(chest);
    expect(r.status).toBe("ok");
    expect(r.root).toBe(r.asset!.root);
  });
});

describe("validate", () => {
  it("finds NaN positions and out-of-range indices", () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, NaN, 0, 0, 1, 0], 3));
    g.setIndex([0, 1, 7]);
    const mesh = new THREE.Mesh(g);
    mesh.name = "bad";
    const problems = validate(mesh);
    expect(problems.filter((p) => p.level === "error").map((p) => p.message).join("\n")).toMatch(/NaN|not a number/i);
    expect(problems.some((p) => /index/i.test(p.message))).toBe(true);
  });

  it("warns when a character has no skeleton", () => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry());
    expect(validate(mesh, "character").some((p) => p.level === "warning" && /skeleton|bones/i.test(p.message))).toBe(true);
    expect(validate(mesh, "prop")).toEqual([]);
  });
});

describe("kit", () => {
  const rig = () => skeleton({ name: "base", at: [0, 0, 0], children: [{ name: "elbow", at: [0, 0.5, 0], tail: [0, 1, 0] }] });

  it("skins with weights that sum to 1 and follow the nearest bone", () => {
    const g = new THREE.CylinderGeometry(0.08, 0.08, 1, 8, 10).translate(0, 0.5, 0);
    const r = rig();
    const mesh = skin(g, r);
    const w = mesh.geometry.getAttribute("skinWeight");
    const idx = mesh.geometry.getAttribute("skinIndex");
    const pos = mesh.geometry.getAttribute("position");
    for (let i = 0; i < w.count; i++) {
      expect(w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i)).toBeCloseTo(1, 5);
      const y = pos.getY(i);
      // The heaviest influence is the bone the vertex sits along.
      const weights = [w.getX(i), w.getY(i), w.getZ(i), w.getW(i)];
      const top = idx.getComponent(i, weights.indexOf(Math.max(...weights)));
      if (y < 0.3) expect(r.bones[top].name).toBe("base");
      if (y > 0.7) expect(r.bones[top].name).toBe("elbow");
    }
    expect(validate(mesh, "creature")).toEqual([]);
  });

  it("binds rigid parts to one bone each", () => {
    const r = rig();
    const mesh = skinParts(
      [
        { geometry: new THREE.BoxGeometry(0.2, 0.5, 0.2).translate(0, 0.25, 0), bone: "base", color: "#ff0000" },
        { geometry: new THREE.BoxGeometry(0.2, 0.5, 0.2).translate(0, 0.75, 0), bone: "elbow", color: "#0000ff" },
      ],
      r,
    );
    const w = mesh.geometry.getAttribute("skinWeight");
    const idx = mesh.geometry.getAttribute("skinIndex");
    const names = new Set<string>();
    for (let i = 0; i < w.count; i++) {
      expect(w.getX(i)).toBe(1);
      names.add(r.bones[idx.getX(i)].name);
    }
    expect([...names].sort()).toEqual(["base", "elbow"]);
    expect(mesh.geometry.getAttribute("color")).toBeDefined();
  });

  it("refuses two bones with one name", () => {
    expect(() => skeleton({ name: "a", at: [0, 0, 0], children: [{ name: "a", at: [0, 1, 0] }] })).toThrow(/two bones are named "a"/);
  });
});

describe("hashSources", () => {
  it("is stable and independent of file order", async () => {
    const a = await hashSources([{ path: "a.asset.js", text: "x" }, { path: "b.js", text: "y" }]);
    const b = await hashSources([{ path: "b.js", text: "y" }, { path: "a.asset.js", text: "x" }]);
    const c = await hashSources([{ path: "a.asset.js", text: "x!" }, { path: "b.js", text: "y" }]);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});
