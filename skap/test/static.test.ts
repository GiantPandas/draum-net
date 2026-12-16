import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkGraph } from "../src/node/graph.js";
import { readHeader, statusOf } from "../src/runtime/header.js";
import { coerce, readParamSpecs, resolveParams } from "../src/runtime/params.js";
import { checkSource } from "../src/shared/check.js";

const HEADER = "export const asset = { format: 1, type: 'prop', name: 'Box' };";
const BUILD = "export default function build() { return new THREE.Mesh(new THREE.BoxGeometry()); }";

function folder(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "skap-static-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  return root;
}

describe("params", () => {
  it("reads specs and the shorthand defaults", () => {
    const { specs, errors } = readParamSpecs({
      width: { type: "number", default: 0.9, min: 0.4, max: 2, step: 0.05 },
      count: { type: "int", default: 4, min: 1, max: 8 },
      lid: true,
      wood: "#9A6B3F",
      label: "chest",
      style: { type: "select", default: "iron", options: ["iron", "gold"] },
    });
    expect(errors).toEqual([]);
    expect(specs.lid).toEqual({ type: "boolean", default: true });
    expect(specs.wood).toEqual({ type: "color", default: "#9a6b3f" });
    expect(specs.label).toEqual({ type: "string", default: "chest" });
    expect(specs.style.type).toBe("select");
  });

  it("leaves bad specs out and says why", () => {
    const { specs, errors } = readParamSpecs({
      a: { type: "number", default: "x" },
      b: { type: "number", default: 1, min: 5, max: 2 },
      c: { type: "select", default: "z", options: ["x", "y"] },
      d: { type: "vector", default: 1 },
      e: { type: "number", default: 1, slider: true },
    });
    expect(Object.keys(specs)).toEqual(["e"]);
    expect(errors).toEqual([
      'param "a": default must be a number',
      'param "b": min is above max',
      'param "c": default must be one of its options',
      expect.stringMatching(/^param "d": type must be one of/),
      'param "e": unknown key "slider" ignored',
    ]);
  });

  it("coerces values to what the spec allows", () => {
    const { specs } = readParamSpecs({ n: { type: "int", default: 3, min: 1, max: 5 }, c: { type: "color", default: "#ffffff" }, s: { type: "select", default: "a", options: ["a", "b"] } });
    expect(coerce(specs.n, 9.6)).toBe(5);
    expect(coerce(specs.n, "2.4")).toBe(2);
    expect(coerce(specs.n, "oops")).toBe(3);
    expect(coerce(specs.c, "red")).toBe("#ffffff");
    expect(coerce(specs.s, "b")).toBe("b");
    expect(resolveParams(specs, { n: 2, extra: 1 })).toEqual({ n: 2, c: "#ffffff", s: "a" });
  });
});

describe("header", () => {
  it("reads a full header with defaults filled in", () => {
    const { header, problems } = readHeader({ format: 1, type: "prop", name: "Chest", tags: ["loot"], budget: { triangles: 3000 }, lods: [0.5, 0.2], units: "cm" });
    expect(problems).toEqual([]);
    expect(header).toMatchObject({ format: 1, type: "prop", name: "Chest", tags: ["loot"], budget: { triangles: 3000 }, lods: [0.5, 0.2], units: "cm" });
  });

  it("breaks on a missing header, format, type or name", () => {
    expect(readHeader(undefined).problems[0].message).toMatch(/^not an asset/);
    const { header, problems } = readHeader({ format: 2, type: "Prop" });
    expect(header).toBeNull();
    expect(problems.map((p) => p.level)).toEqual(["error", "error", "error"]);
    expect(statusOf(problems)).toBe("broken");
  });

  it("allows a game's own type with a note, and warns on bad optional fields", () => {
    const { header, problems } = readHeader({ format: 1, type: "spell-fx", name: "Fireball", lods: [0.2, 0.5], budget: { tris: 3 }, colour: "red" });
    expect(header?.type).toBe("spell-fx");
    expect(header?.lods).toEqual([]);
    expect(problems.map((p) => p.level)).toEqual(["note", "warning", "warning", "warning"]);
    expect(statusOf(problems)).toBe("warn");
  });
});

describe("static source check", () => {
  it("reads the header and params literals without running the file", () => {
    const r = checkSource(`import * as THREE from 'three';\n${HEADER}\nexport const params = { size: 1, tint: '#ff0000' };\n${BUILD}`);
    expect(r.error).toBeUndefined();
    expect(r.hasDefault).toBe(true);
    expect(r.statics.asset).toMatchObject({ literal: true, value: { format: 1, type: "prop", name: "Box" }, line: 2 });
    expect(r.statics.params?.value).toEqual({ size: 1, tint: "#ff0000" });
  });

  it("marks a computed header as not a literal", () => {
    const r = checkSource(`const n = 'Box';\nexport const asset = { format: 1, type: 'prop', name: n };\n${BUILD}`);
    expect(r.statics.asset).toMatchObject({ literal: false, line: 2 });
  });

  it("refuses libraries the page does not provide", () => {
    const r = checkSource(`import fs from 'node:fs';\n${HEADER}`);
    expect(r.error?.message).toMatch(/^cannot import "node:fs"/);
    expect(r.error?.line).toBe(1);
  });

  it("gives syntax errors a line and column", () => {
    const r = checkSource("export const asset = { format: 1,, };");
    expect(r.error?.message).toMatch(/^SyntaxError/);
    expect(r.error?.line).toBe(1);
  });
});

describe("import graph", () => {
  const TOP = `import * as THREE from 'three';\nimport { leg } from './parts/leg.js';\n${HEADER}\n${BUILD}`;

  it("follows relative imports and returns the header", () => {
    const root = folder({ "table.asset.js": TOP, "parts/leg.js": "export const leg = 1;" });
    const g = checkGraph(root, "table.asset.js");
    expect(g.error).toBeUndefined();
    expect(g.files).toEqual(["table.asset.js", "parts/leg.js"]);
    expect(g.header?.name).toBe("Box");
  });

  it("needs the .asset.js name", () => {
    const root = folder({ "table.js": TOP });
    expect(checkGraph(root, "table.js").error?.message).toMatch(/named <name>\.asset\.js/);
  });

  it("names a missing import and who imported it", () => {
    const root = folder({ "table.asset.js": TOP });
    expect(checkGraph(root, "table.asset.js").error).toMatchObject({ file: "table.asset.js", message: 'cannot find "./parts/leg.js" (imported by table.asset.js)' });
  });

  it("refuses imports outside the asset's folder", () => {
    const root = folder({ "a/table.asset.js": `import '../../secret.js';\n${HEADER}\n${BUILD}` });
    expect(checkGraph(path.join(root, "a"), "table.asset.js").error?.message).toMatch(/outside the asset's folder/);
  });

  it("needs a literal header and a default export", () => {
    const root = folder({
      "computed.asset.js": `const t = 'prop';\nexport const asset = { format: 1, type: t, name: 'X' };\n${BUILD}`,
      "nobuild.asset.js": HEADER,
      "noheader.asset.js": BUILD,
    });
    expect(checkGraph(root, "computed.asset.js").error).toMatchObject({ line: 2, message: expect.stringMatching(/plain literal/) });
    expect(checkGraph(root, "nobuild.asset.js").error?.message).toMatch(/export default function build/);
    expect(checkGraph(root, "noheader.asset.js").error?.message).toMatch(/^not an asset/);
  });
});
