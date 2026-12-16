import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { materialFromLiteral, meshFromLiteral, MESH_SHAPES } from "../src/engine/literals.ts";

const mesh = (lit: Record<string, unknown>) => meshFromLiteral(lit, "MeshInstance3D.mesh");
const material = (lit: Record<string, unknown>) => materialFromLiteral(lit, "MeshInstance3D.material");

function extent(g: THREE.BufferGeometry): number[] {
  g.computeBoundingBox();
  const s = g.boundingBox!.getSize(new THREE.Vector3());
  return s.toArray().map((v) => Math.round(v * 1000) / 1000);
}

describe("mesh literals", () => {
  it("make every shape at the sizes CollisionShape3D uses for the same names", () => {
    expect(extent(mesh({ shape: "box" }))).toEqual([1, 1, 1]);
    expect(extent(mesh({ shape: "box", size: [4, 0.5, 2] }))).toEqual([4, 0.5, 2]);
    expect(extent(mesh({ shape: "sphere", radius: 2 }))).toEqual([4, 4, 4]);
    // a plane lies on the ground, facing up
    expect(extent(mesh({ shape: "plane", size: [6, 3] }))).toEqual([6, 0, 3]);
    expect(mesh({ shape: "plane" }).getAttribute("normal").getY(0)).toBeCloseTo(1);
    expect(extent(mesh({ shape: "cylinder", radius: 0.5, height: 3 }))).toEqual([1, 3, 1]);
    // a capsule's height is its whole length, as for CollisionShape3D
    expect(extent(mesh({ shape: "capsule", radius: 0.4, height: 1.6 }))).toEqual([0.8, 1.6, 0.8]);
    expect(extent(mesh({ shape: "cone" }))).toEqual([1, 1, 1]);
    // a torus lies flat
    expect(extent(mesh({ shape: "torus", radius: 1, tube: 0.25 }))).toEqual([2.5, 0.5, 2.5]);
    expect(MESH_SHAPES).toEqual(["box", "sphere", "plane", "cylinder", "capsule", "cone", "torus"]);
  });

  it("share one geometry between equal literals, whatever the key order", () => {
    expect(mesh({ shape: "box", size: [1, 2, 3] })).toBe(mesh({ size: [1, 2, 3], shape: "box" }));
    expect(mesh({ shape: "box" })).toBe(mesh({ shape: "box", size: [1, 1, 1] }));
    expect(mesh({ shape: "box", size: [1, 2, 3] })).not.toBe(mesh({ shape: "box", size: [1, 2, 4] }));
    expect(mesh({ shape: "sphere", segments: 8 }).getAttribute("position").count).toBeLessThan(mesh({ shape: "sphere" }).getAttribute("position").count);
  });

  it("say what is wrong and what is allowed", () => {
    expect(() => mesh({ size: [1, 1, 1] })).toThrow("MeshInstance3D.mesh needs a shape: { shape: 'box' | 'sphere' | 'plane' | 'cylinder' | 'capsule' | 'cone' | 'torus', … }");
    expect(() => mesh({ shape: "cube" })).toThrow('MeshInstance3D.mesh: unknown shape "cube" (box, sphere, plane, cylinder, capsule, cone, torus)');
    expect(() => mesh({ shape: "box", radius: 1 })).toThrow('MeshInstance3D.mesh: a box has no "radius" (it takes size, segments)');
    expect(() => mesh({ shape: "sphere", szie: 1 })).toThrow('a sphere has no "szie" (it takes radius, segments)');
    expect(() => mesh({ shape: "box", size: [1, 1] })).toThrow("MeshInstance3D.mesh.size must be [x, y, z] in metres, each above 0, got [1,1]");
    expect(() => mesh({ shape: "plane", size: [1, 1, 1] })).toThrow("size must be [width, depth] in metres");
    expect(() => mesh({ shape: "sphere", radius: -1 })).toThrow("MeshInstance3D.mesh.radius must be a number above 0 (metres), got -1");
    expect(() => mesh({ shape: "cylinder", height: "2" })).toThrow('height must be a number above 0 (metres), got "2"');
    expect(() => mesh({ shape: "sphere", segments: 2 })).toThrow("segments must be a whole number from 3 to 512, got 2");
    expect(() => mesh({ shape: "box", segments: 1.5 })).toThrow("segments must be a whole number from 1 to 512, got 1.5");
    expect(() => mesh({ shape: "capsule", radius: 0.5, height: 0.8 })).toThrow("a capsule's height is its whole length, caps included: 0.8 is less than twice the radius 0.5");
    expect(() => mesh({ shape: "torus", radius: 0.2, tube: 0.5 })).toThrow("the torus's tube 0.5 is thicker than its radius 0.2");
  });
});

describe("material literals", () => {
  it("make a MeshStandardMaterial with the engine's defaults", () => {
    const m = material({});
    expect(m).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(`#${m.color.getHexString()}`).toBe("#b8bcc4");
    expect(m.roughness).toBe(0.7);
    expect(m.metalness).toBe(0);
    const gold = material({ color: "#f2c14e", metalness: 0.6, roughness: 0.3, emissive: "orange", emissiveIntensity: 2, flatShading: true });
    expect(`#${gold.color.getHexString()}`).toBe("#f2c14e");
    expect(`#${gold.emissive.getHexString()}`).toBe("#ffa500");
    expect([gold.metalness, gold.roughness, gold.emissiveIntensity, gold.flatShading]).toEqual([0.6, 0.3, 2, true]);
  });

  it("are transparent when opacity is below 1 unless told otherwise", () => {
    expect(material({ opacity: 0.5 }).transparent).toBe(true);
    expect(material({ opacity: 0.5, transparent: false }).transparent).toBe(false);
    expect(material({}).transparent).toBe(false);
  });

  it("share one material between equal literals, colours compared by value", () => {
    expect(material({ color: "#ff0000", roughness: 0.5 })).toBe(material({ roughness: 0.5, color: "red" }));
    expect(material({ color: 0xff0000, roughness: 0.5 })).toBe(material({ roughness: 0.5, color: "#f00" }));
    expect(material({})).toBe(material({ color: "#b8bcc4", roughness: 0.7 }));
    expect(material({ color: "red" })).not.toBe(material({ color: "blue" }));
  });

  it("take a game image as map, white unless tinted", () => {
    const m = material({ map: "textures/bricks.png" });
    expect(m.map?.name).toBe("textures/bricks.png");
    expect(m.map?.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(`#${m.color.getHexString()}`).toBe("#ffffff");
    expect(material({ map: "./textures/bricks.png", roughness: 0.7 }).map).toBe(m.map);
  });

  it("say what is wrong and what is allowed", () => {
    expect(() => material({ colour: "red" })).toThrow('MeshInstance3D.material has no "colour" (it takes color, roughness, metalness, emissive, emissiveIntensity, opacity, transparent, flatShading, map, repeat, offset)');
    expect(() => material({ color: "blu" })).toThrow(`MeshInstance3D.material.color must be a colour like '#c0a060' or 'tomato', got "blu"`);
    expect(() => material({ color: "#12345" })).toThrow("color must be a colour");
    expect(() => material({ roughness: 2 })).toThrow("MeshInstance3D.material.roughness must be a number from 0 to 1, got 2");
    expect(() => material({ opacity: -0.1 })).toThrow("opacity must be a number from 0 to 1");
    expect(() => material({ emissiveIntensity: 101 })).toThrow("emissiveIntensity must be a number from 0 to 100");
    expect(() => material({ flatShading: 1 })).toThrow("flatShading must be true or false, got 1");
    expect(() => material({ map: "bricks.svg" })).toThrow("map must be an image file in the game folder, like 'textures/bricks.png', got \"bricks.svg\"");
    expect(() => material({ map: "../x.png" })).toThrow("map must be an image file in the game folder");
    expect(() => material({ map: "https://example.com/x.png" })).toThrow("map must be an image file in the game folder");
  });
});
