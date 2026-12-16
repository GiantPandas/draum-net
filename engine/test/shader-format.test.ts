import { describe, expect, it } from "vitest";
import { coerceParam, glslErrors, readShaderHeader, readShaderParams, resolveShaderParams, shaderStatus } from "../src/engine/shader-format.ts";

describe("shader header", () => {
  it("reads a header and says what a broken one lacks", () => {
    const ok = readShaderHeader({ format: 1, kind: "material", name: "Water", tags: ["liquid"] });
    expect(ok.problems).toEqual([]);
    expect(ok.header).toMatchObject({ format: 1, kind: "material", name: "Water", tags: ["liquid"] });
    expect(readShaderHeader(undefined).problems[0].message).toBe("not a shader: needs a header, export const shader = { format: 1, kind: 'material', name: '…' }");
    const bad = readShaderHeader({ format: 2, kind: "post", name: "" });
    expect(bad.header).toBeNull();
    expect(bad.problems.map((p) => p.message)).toEqual([
      "shader format 2 is not one this engine reads (1)",
      `the header needs kind: 'material' (a material for meshes) or 'screen' (a pass over the frame, for ScreenEffect), got "post"`,
      "the header needs a name",
    ]);
    const extra = readShaderHeader({ format: 1, kind: "screen", name: "Fade", colour: "red" });
    expect(extra.header?.kind).toBe("screen");
    expect(extra.problems).toEqual([{ level: "warning", message: 'header: unknown key "colour" (known: format, kind, name, tags, description, author, license)' }]);
    expect(shaderStatus(extra.problems)).toBe("warn");
    expect(shaderStatus(bad.problems)).toBe("broken");
  });
});

describe("shader params", () => {
  it("read specs, shorthands included, and flag bad ones", () => {
    const { specs, problems } = readShaderParams({
      speed: { type: "number", default: 1, min: 0, max: 5 },
      bands: { type: "int", default: 6, min: 1 },
      tint: "#FF8800",
      glow: true,
      width: 0.2,
      dir: [1, 0],
      offset: { type: "vec3", default: [0, 1, 0], min: -1, max: 1 },
      noise: { type: "texture", default: "textures/noise.png" },
      mode: { type: "select", default: "add", options: ["add", "mix"] },
      label: "hello",
      broken: { type: "float", default: 1 },
      far: { type: "number", default: 9, max: 5, unit: "m" },
    });
    expect(specs.tint).toEqual({ type: "color", default: "#ff8800" });
    expect(specs.glow).toEqual({ type: "boolean", default: true });
    expect(specs.width).toMatchObject({ type: "number", default: 0.2 });
    expect(specs.dir).toMatchObject({ type: "vec2", default: [1, 0] });
    expect(specs.label).toEqual({ type: "string", default: "hello" });
    expect(specs.noise).toEqual({ type: "texture", default: "textures/noise.png" });
    expect(specs.broken).toBeUndefined();
    expect(problems).toEqual([
      { level: "error", message: 'param "broken": type must be one of number, int, boolean, color, select, string, vec2, vec3, vec4, texture, got "float"' },
      { level: "warning", message: 'param "far": unknown key "unit" ignored (a number takes default, label, min, max, step)' },
      { level: "warning", message: 'param "far": default 9 is above max 5' },
    ]);
    expect(readShaderParams({ t: { type: "texture", default: "../up.png" } }).problems[0].message).toBe(
      "param \"t\": default must be an image file in the game folder ('textures/water.png') or null",
    );
  });

  it("resolve defaults < params.json < the node's params, coerced to the spec", () => {
    const { specs } = readShaderParams({
      speed: { type: "number", default: 1, min: 0, max: 5 },
      bands: { type: "int", default: 6, min: 1, max: 32 },
      tint: "#336699",
      offset: { type: "vec3", default: [0, 0, 0], min: -1, max: 1 },
      noise: { type: "texture", default: null },
    });
    const r = resolveShaderParams(specs, { bands: 8, speed: 2 }, { speed: 9, tint: "#ABCDEF", offset: [2, 0.5, -3], noise: "textures/n.png", speeed: 1 });
    expect(r.values).toEqual({ speed: 5, bands: 8, tint: "#abcdef", offset: [1, 0.5, -1], noise: "textures/n.png" });
    expect(r.unknown).toEqual(["speeed"]);
    expect(resolveShaderParams(specs).values).toEqual({ speed: 1, bands: 6, tint: "#336699", offset: [0, 0, 0], noise: null });
    // a value that does not fit its type falls back to the default
    expect(coerceParam(specs.tint, "red")).toBe("#336699");
    expect(coerceParam(specs.bands, 3.6)).toBe(4);
    expect(coerceParam(specs.offset, [1, 2])).toEqual([0, 0, 0]);
    expect(coerceParam(specs.noise, "notes.txt")).toBeNull();
  });
});

describe("GLSL errors", () => {
  it("map a compile log back to lines of the shader file", () => {
    const file = [
      "export default function () {",
      "  return new THREE.ShaderMaterial({",
      "    fragmentShader: /* glsl */ `",
      "      void main() {",
      "        gl_FragColor = vec4(glowLevel);",
      "      }`,",
      "  });",
      "}",
    ].join("\n");
    const glsl = ["precision highp float;", "void main() {", "  gl_FragColor = vec4(glowLevel);", "}"].join("\n");
    const log = "ERROR: 0:3: 'glowLevel' : undeclared identifier\nERROR: 0:3: 'constructor' : not enough data provided for construction\n";
    expect(glslErrors("fragment", log, glsl, file)).toEqual([
      { stage: "fragment", message: "'glowLevel' : undeclared identifier", glslLine: 3, code: "gl_FragColor = vec4(glowLevel);", line: 5 },
      { stage: "fragment", message: "'constructor' : not enough data provided for construction", glslLine: 3, code: "gl_FragColor = vec4(glowLevel);", line: 5 },
    ]);
    // GLSL on the same line as the template's closing quote
    const oneLine = glslErrors("fragment", "ERROR: 0:2: 'tint' : undeclared identifier", "precision highp float;\nvoid main() { gl_FragColor = tint; }", "x\n  void main() { gl_FragColor = tint; }`,\n");
    expect(oneLine[0].line).toBe(2);
    // a line as short as `}` is in the vertex and the fragment shader: the lines around it say which
    const two = [
      "    vertexShader: `",
      "void main() {",
      "  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);",
      "}",
      "`,",
      "    fragmentShader: `",
      "void main() {",
      "  vec3 c = vec3(0.5);",
      "  gl_FragColor = vec4(c, 1.0)",
      "}",
      "`,",
    ].join("\n");
    const fragment = ["precision highp float;", "uniform mat4 viewMatrix;", "", "void main() {", "  vec3 c = vec3(0.5);", "  gl_FragColor = vec4(c, 1.0)", "}"].join("\n");
    expect(glslErrors("fragment", "ERROR: 0:7: '}' : syntax error", fragment, two)[0]).toMatchObject({ glslLine: 7, code: "}", line: 10 });
    const vertex = ["precision highp float;", "void main() {", "  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);", "}"].join("\n");
    expect(glslErrors("vertex", "ERROR: 0:4: '}' : syntax error", vertex, two)[0]).toMatchObject({ line: 4 });
    // no file text: no line, the GLSL is still shown
    expect(glslErrors("vertex", "ERROR: 0:1: 'x' : syntax error", "x", null)).toEqual([{ stage: "vertex", message: "'x' : syntax error", glslLine: 1, code: "x", line: undefined }]);
  });
});
