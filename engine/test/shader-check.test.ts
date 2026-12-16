import { describe, expect, it } from "vitest";
import { checkShaderSource } from "../src/node/check.ts";

/** The static check of a .shader.js file: what it finds without running the file, and where. */
const at = (code: string) => checkShaderSource(code).problems.map((p) => `${p.level} ${p.line ?? "-"}: ${p.message}`);

describe("checkShaderSource", () => {
  it("passes a shader with a literal header, params and a default function", () => {
    const r = checkShaderSource(`import * as THREE from 'three';
export const shader = { format: 1, kind: 'material', name: 'Water', tags: ['liquid'] };
export const params = {
  deep: '#0a3d62',
  speed: { type: 'number', default: 1, min: 0, max: 5 },
  drift: { type: 'vec2', default: [0.1, 0], min: -1, max: 1 },
  map: { type: 'texture', default: null },
};
export default function (p, { time }) { return new THREE.MeshBasicMaterial({ color: p.deep }); }
`);
    expect(r.parsed).toBe(true);
    expect(r.problems).toEqual([]);
    expect(r.header).toMatchObject({ format: 1, kind: "material", name: "Water" });
    expect(Object.keys(r.specs)).toEqual(["deep", "speed", "drift", "map"]);
    expect(r.specs.drift).toMatchObject({ type: "vec2", default: [0.1, 0] });
  });

  it("says a file that does not parse is broken, at the line", () => {
    const r = checkShaderSource(`export const shader = { format: 1, kind: 'material', name: 'X' };\nexport default function (p) {\n  return new THREE.MeshBasicMaterial({ color: p.tint };\n}\n`);
    expect(r.parsed).toBe(false);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatchObject({ level: "error", line: 3 });
  });

  it("puts header problems at the key they are about", () => {
    expect(at(`export const shader = {
  format: 1,
  kind: 'post',
  name: 'Fade',
  colour: 'red',
};
export default function () {}
`)).toEqual([
      `error 3: the header needs kind: 'material' (a material for meshes) or 'screen' (a pass over the frame, for ScreenEffect), got "post"`,
      'warning 5: header: unknown key "colour" (known: format, kind, name, tags, description, author, license)',
    ]);
  });

  it("needs the header as a plain literal", () => {
    expect(at(`const kind = 'material';\nexport const shader = { format: 1, kind, name: 'X' };\nexport default () => null;\n`)).toEqual([
      "error 2: the shader header must be a plain literal (no variables or calls), so tools can read it without running the file",
    ]);
    expect(at(`export default function () {}\n`)).toEqual(["error -: not a shader: needs a header, export const shader = { format: 1, kind: 'material', name: '…' }"]);
  });

  it("puts param problems at the param, and warns on params that are not a literal", () => {
    expect(at(`export const shader = { format: 1, kind: 'material', name: 'X' };
export const params = {
  speed: { type: 'number', default: 9, min: 0, max: 5 },
  offset: { type: 'vec3', default: [0, 1] },
  look: { type: 'select', default: 'soft', options: ['hard', 'flat'] },
};
export default function () {}
`)).toEqual([
      'warning 3: param "speed": default 9 is above max 5',
      'error 4: param "offset": default must be a list of 3 numbers',
      'error 5: param "look": default must be one of its options',
    ]);
    expect(at(`const base = { speed: 1 };\nexport const shader = { format: 1, kind: 'material', name: 'X' };\nexport const params = { ...base };\nexport default function () {}\n`)).toEqual([
      "warning 3: params is not a plain literal (no variables or calls), so the studio cannot show its controls without running the file",
    ]);
  });

  it("needs a default export that is a function", () => {
    const head = `export const shader = { format: 1, kind: 'screen', name: 'X' };\n`;
    expect(at(head)).toEqual(["error -: a shader needs `export default function (p, { time, base, texture, resolution }) { … }` returning a pass, { uniforms, vertexShader, fragmentShader }"]);
    expect(at(`${head}export default { uniforms: {} };\n`)).toEqual([
      "error 2: the default export must be a function (p, { time, base, texture, resolution }) returning a pass, { uniforms, vertexShader, fragmentShader }, got an object",
    ]);
    expect(at(`${head}class Pass {}\nexport default Pass;\n`)).toEqual([expect.stringMatching(/^error 3: the default export must be a function .*, got a class$/)]);
    // a name bound to a function, and a value only running the file tells, pass
    expect(at(`${head}function pass() { return {}; }\nexport default pass;\n`)).toEqual([]);
    expect(at(`${head}const make = () => {};\nexport default make;\n`)).toEqual([]);
    expect(at(`${head}import build from './lib.js';\nexport default build;\n`)).toEqual([]);
  });
});
