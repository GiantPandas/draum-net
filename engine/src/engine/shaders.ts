import * as THREE from "three";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { asRender } from "./harness/context.js";
import { textureAt } from "./literals.js";
import type { Node3D } from "./node.js";
import { studioEnvironment } from "./nodes.js";
import { Random, withNativeRandom } from "./random.js";
import {
  glslErrors,
  readShaderHeader,
  readShaderParams,
  resolveShaderParams,
  SHADER_FILE,
  shaderStatus,
  type ShaderHeader,
  type ShaderKind,
  type ShaderParamSpecs,
  type ShaderParamValue,
  type ShaderProblem,
  type ShaderStatus,
} from "./shader-format.js";
import type { GameSource } from "./source.js";
import { locate } from "./trace.js";
import { normalise, type SceneTree } from "./tree.js";

/**
 * Shader assets: `*.shader.js` files that make a material for meshes (kind 'material') or a pass over the frame
 * (kind 'screen', for ScreenEffect). They load like skap assets: every shader a scene names is imported before the
 * game starts, a material is built once per (shader, params, base material) and shared, and a broken shader (an
 * import error, a throw, a wrong return value, GLSL that does not compile) draws as a magenta and black checker with a
 * warning, never a crash.
 *
 *   // shaders/water.shader.js
 *   export const shader = { format: 1, kind: 'material', name: 'Water' };
 *   export const params = { deep: { type: 'color', default: '#0a3d62' }, speed: { type: 'number', default: 1 } };
 *   export default function material(p, { time, base, texture, resolution }) { return new THREE.ShaderMaterial({ … }) }
 *   export function update(material, p, { time, dt }) { … }   // optional: before a frame, once per tick since the last
 */

/** What a shader's default export (and its update) gets besides the params. */
export interface ShaderContext {
  /** Game time in seconds, as a uniform shared by every shader: put it in your uniforms as it is. */
  time: { value: number };
  /** The material the shader replaces (a copy of it), to extend: clone it and add an onBeforeCompile. Null for screen shaders. */
  base: THREE.Material | null;
  /** A game image as a texture (sRGB, shared by path); null gives null. */
  texture(path: string | null): THREE.Texture | null;
  /** The view's size in pixels (the drawing buffer), as a uniform. */
  resolution: { value: THREE.Vector2 };
  /**
   * In update(): the tick's length in game seconds. update() runs before a frame once for each tick since the frame
   * before (time is that tick's), or once with dt 0 when no tick ran, so a shader that adds up dt shows the same at a
   * game time however many frames were drawn. 0 in the default export.
   */
  dt: number;
}

type Build = (p: Record<string, unknown>, ctx: ShaderContext) => unknown;
type Update = (material: THREE.Material, p: Record<string, unknown>, ctx: ShaderContext) => void;

// ---- props -------------------------------------------------------------------------------------------------------------

const declared = new Set<string>();

function shown(v: unknown): string {
  if (v === null) return "null";
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "object") return (v as object).constructor?.name ?? "an object";
  return `${typeof v} ${String(v)}`;
}

function isPlain(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** A shader prop's file, normalised; null for none. `what` names the prop in the error. */
export function shaderPath(v: unknown, what: string): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !SHADER_FILE.test(v) || v.startsWith("/") || v.includes("://") || v.split("/").includes("..")) {
    throw new Error(`${what} must be a shader file in the game folder, like 'shaders/water.shader.js', got ${shown(v)}`);
  }
  return normalise(v);
}

/** A params prop: an object of param values (or nothing). */
export function shaderParams(v: unknown, what: string): Record<string, unknown> {
  if (v === undefined || v === null) return {};
  if (!isPlain(v)) throw new Error(`${what} must be an object of param values, like { speed: 2 }, got ${shown(v)}`);
  return v;
}

/** Records that a scene uses this shader, so it is loaded before the game starts. */
export function declareShader(path: string | null) {
  if (path) declared.add(path);
}

/** An entry of an Asset's or MultiMesh3D's `materials`: the shader that replaces a material, and its params. */
export interface ShaderUse {
  shader: string;
  params?: Record<string, unknown>;
}
export type MaterialShaders = Record<string, ShaderUse>;

/**
 * Checks a `materials` prop (`{ cloth: { shader, params }, '*': { shader } }`) and returns it with normalised paths.
 * Keys are material names or part (mesh) names of the asset; '*' is every material.
 */
export function materialShaders(v: unknown, what: string): MaterialShaders {
  if (v === undefined || v === null) return {};
  if (!isPlain(v)) throw new Error(`${what}.materials must be { <material or part name> | '*': { shader: 'shaders/x.shader.js', params } }, got ${shown(v)}`);
  const out: MaterialShaders = {};
  for (const [k, e] of Object.entries(v)) {
    const at = `${what}.materials[${JSON.stringify(k)}]`;
    if (!k) throw new Error(`${what}.materials: a key must name a material or part, or be '*'`);
    if (!isPlain(e)) throw new Error(`${at} must be { shader: 'shaders/x.shader.js', params }, got ${shown(e)}`);
    for (const key of Object.keys(e)) if (key !== "shader" && key !== "params") throw new Error(`${at} has no "${key}" (it takes shader, params)`);
    const shader = shaderPath(e.shader, `${at}.shader`);
    if (!shader) throw new Error(`${at} needs shader: 'shaders/x.shader.js'`);
    out[k] = { shader, params: shaderParams(e.params, `${at}.params`) };
  }
  return out;
}

/** Declares every shader of a `materials` prop. */
export function declareMaterialShaders(m: MaterialShaders) {
  for (const e of Object.values(m)) declareShader(e.shader);
}

/** The entry of `materials` for a part: by its name, then its material's name, then '*'. */
export function shaderFor(m: MaterialShaders, part: string, material: string): ShaderUse | null {
  return (part && m[part]) || (material && m[material]) || m["*"] || null;
}

/** Warns about `materials` keys that name none of the parts and materials an asset has. */
export function warnUnmatched(m: MaterialShaders, names: Set<string>, src: string, user: Node3D) {
  const unknown = Object.keys(m).filter((k) => k !== "*" && !names.has(k));
  if (!unknown.length) return;
  const known = [...names].filter((n) => n).join(", ");
  user.tree?._warn(`${src}: materials ${unknown.map((k) => `"${k}"`).join(", ")} name no part or material of the asset (its parts and materials: ${known})`, user);
}

// ---- the placeholder ---------------------------------------------------------------------------------------------------

let brokenMaterial: THREE.MeshStandardMaterial | null = null;

/**
 * The material a broken shader draws with: a lit magenta and black checker in the part's own space (it needs no UVs),
 * on a standard material so skinned and instanced parts still move.
 */
export function placeholderMaterial(): THREE.Material {
  if (!brokenMaterial) {
    const m = withNativeRandom(() => new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.6 }));
    m.name = "broken-shader";
    m.onBeforeCompile = (s) => {
      s.vertexShader = `varying vec3 vBrokenAt;\n${s.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n\tvBrokenAt = transformed;")}`;
      s.fragmentShader = `varying vec3 vBrokenAt;\n${s.fragmentShader.replace(
        "#include <color_fragment>",
        "#include <color_fragment>\n\t{ vec3 q = floor( vBrokenAt * 4.0 + 1e-3 ); diffuseColor.rgb = mod( q.x + q.y + q.z, 2.0 ) < 0.5 ? vec3( 1.0, 0.0, 1.0 ) : vec3( 0.02 ); }",
      )}`;
    };
    m.customProgramCacheKey = () => "draum:broken-shader";
    brokenMaterial = m;
  }
  return brokenMaterial;
}

const COPY_VERTEX = `varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;

/** A broken screen shader: the frame with a magenta and black checker over it, so the game stays playable. */
function placeholderPass(): ShaderPass {
  return new ShaderPass(
    new THREE.ShaderMaterial({
      name: "broken-shader",
      uniforms: { tDiffuse: { value: null } },
      vertexShader: COPY_VERTEX,
      fragmentShader: `uniform sampler2D tDiffuse;
varying vec2 vUv;
void main() {
	vec4 c = texture2D( tDiffuse, vUv );
	vec2 q = floor( gl_FragCoord.xy / 24.0 );
	vec3 k = mod( q.x + q.y, 2.0 ) < 0.5 ? vec3( 1.0, 0.0, 1.0 ) : vec3( 0.0 );
	gl_FragColor = vec4( mix( c.rgb, k, 0.4 ), 1.0 );
}`,
    }),
  );
}

// ---- drawing off screen ------------------------------------------------------------------------------------------------

/** A float target the scene draws into as onto the canvas (tone mapped, in the output colour space), as EffectStack's. */
export function floatTarget(r: THREE.WebGLRenderer, w: number, h: number): THREE.WebGLRenderTarget {
  const t = new THREE.WebGLRenderTarget(w, h, { type: THREE.FloatType });
  t.texture.colorSpace = r.outputColorSpace;
  (t as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
  return t;
}

/** Draws into a target on a transparent black clear, then gives the canvas back as it was. */
export function drawInto(r: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget, draw: () => void) {
  const color = r.getClearColor(new THREE.Color());
  const alpha = r.getClearAlpha();
  const before = r.getRenderTarget();
  r.setClearColor(0x000000, 0);
  r.setRenderTarget(target);
  try {
    r.clear();
    draw();
  } finally {
    r.setRenderTarget(before);
    r.setClearColor(color, alpha);
  }
}

/** Runs a screen pass over a frame into a target, as the effect stack does for all but the last pass. */
export function runPass(r: THREE.WebGLRenderer, pass: ShaderPass, frame: THREE.WebGLRenderTarget, into: THREE.WebGLRenderTarget) {
  drawInto(r, into, () => {
    pass.renderToScreen = false;
    pass.render(r, into, frame, 0, false);
  });
}

/**
 * What ShaderLibrary.probeBuild draws a new build with: a scene that lends the game's mesh, lights and fog (three draws a
 * scene's children and never asks them for their parent, so nothing moves), the lights a frame adds to a game with
 * none, and a frame for a pass to run over.
 */
interface CompileProbe {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  defaultLights: THREE.Light[];
  target: THREE.WebGLRenderTarget;
  frame: THREE.WebGLRenderTarget;
}

function compileProbe(r: THREE.WebGLRenderer): CompileProbe {
  const scene = new THREE.Scene();
  // the lent objects keep the world matrices the game gave them
  scene.matrixWorldAutoUpdate = false;
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10);
  camera.position.set(0, 0, 4);
  camera.updateMatrixWorld();
  // the kinds of the engine's default lights (Engine.draw adds them when the game has no light): what the program needs
  const sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  return { scene, camera, defaultLights: [new THREE.HemisphereLight(), sun], target: floatTarget(r, 8, 8), frame: floatTarget(r, 8, 8) };
}

/** The lights a frame of the tree draws with: those shown in its scene, or the engine's default ones when it has none. */
function frameLights(tree: SceneTree, probe: CompileProbe): THREE.Light[] {
  if (tree.lights === 0 && !tree.findCamera().rawLight) return probe.defaultLights;
  const out: THREE.Light[] = [];
  tree.scene.traverseVisible((o) => {
    if ((o as THREE.Light).isLight) out.push(o as THREE.Light);
  });
  return out;
}

/** The first mesh at or under `root` that draws with `material`. */
function drawnWith(root: THREE.Object3D, material: THREE.Material): THREE.Mesh | null {
  let found: THREE.Mesh | null = null;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!found && mesh.isMesh && [mesh.material].flat().includes(material)) found = mesh;
  });
  return found;
}

/** `scenes/main.scene.js:14:5 Floor uses shaders/scanlines.shader.js, a 'screen' shader; a MeshInstance3D needs a 'material' shader` */
export function wrongKind(at: string | undefined, node: string, path: string, kind: ShaderKind | null, type: string, needs: ShaderKind): string {
  return `${at ? `${at} ` : ""}${node} uses ${path}, a '${kind}' shader; ${/^[AEIOU]/.test(type) ? "an" : "a"} ${type} needs a '${needs}' shader`;
}

/** The material types three draws from its ShaderLib, by the lib's name, to tell the uniforms a shader added. */
const SHADER_IDS: Record<string, string> = {
  MeshBasicMaterial: "basic",
  MeshLambertMaterial: "lambert",
  MeshPhongMaterial: "phong",
  MeshToonMaterial: "toon",
  MeshStandardMaterial: "physical",
  MeshPhysicalMaterial: "physical",
  MeshMatcapMaterial: "matcap",
  MeshNormalMaterial: "normal",
  MeshDepthMaterial: "depth",
  MeshDistanceMaterial: "distance",
  PointsMaterial: "points",
  LineBasicMaterial: "basic",
  LineDashedMaterial: "dashed",
  SpriteMaterial: "sprite",
  ShadowMaterial: "shadow",
};

/**
 * The uniforms a material has of its own: a ShaderMaterial's, or those an extended material's onBeforeCompile added
 * (known once it is drawn).
 */
export function ownUniforms(r: THREE.WebGLRenderer, m: THREE.Material): Record<string, THREE.IUniform> {
  const sm = m as THREE.ShaderMaterial;
  if (sm.isShaderMaterial) return shaderUniforms(sm);
  const used = (r.properties.get(m) as { uniforms?: Record<string, THREE.IUniform> }).uniforms ?? {};
  const lib = THREE.ShaderLib[SHADER_IDS[m.type] as keyof typeof THREE.ShaderLib]?.uniforms ?? {};
  // three adds clippingPlanes to every built-in material's uniforms
  return Object.fromEntries(Object.entries(used).filter(([k]) => !(k in lib) && k !== "clippingPlanes"));
}

/** A ShaderMaterial's uniforms but for the fog and light uniforms three fills in when fog or lights are on. */
function shaderUniforms(sm: THREE.ShaderMaterial): Record<string, THREE.IUniform> {
  const three = { ...(sm.fog ? THREE.UniformsLib.fog : {}), ...(sm.lights ? THREE.UniformsLib.lights : {}) };
  return Object.fromEntries(Object.entries(sm.uniforms).filter(([k]) => !(k in three)));
}

/** The line of a shader file that gives a uniform its value (`uSpeed: …` or `uSpeed = …`), comments left out. */
function uniformLine(text: string | null, name: string): { line?: number; value?: string; assigns?: boolean } {
  const lines = (text?.split("\n") ?? []).map((l) => (/^\s*(\/\*|\*)/.test(l) ? "" : l.replace(/\/\/.*$/, "")));
  const re = new RegExp(`\\b${name.replace(/\W/g, "")}\\b\\s*([:=])\\s*([^,}\\n]*)`);
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i]);
    // an assignment's value ends at its semicolon
    if (m) return { line: i + 1, value: m[2].trim().replace(/\s*;$/, "") || undefined, assigns: m[1] === "=" };
  }
  return {};
}

/**
 * Uniforms three cannot upload: a bare value (`uSpeed: p.speed`, which uploads as NaN) and an undefined value (a
 * misspelt param, `{ value: p.sped }`). Each uniform must be `{ value: … }` with a value; null is one (a texture not
 * there yet: three binds an empty one). The first such uniform, with the line of the file that gives it, or null.
 */
export function uniformProblem(uniforms: Record<string, unknown>, s: Pick<LoadedShader, "text" | "specs">): { message: string; line?: number } | null {
  const bad = Object.entries(uniforms).filter(([, u]) => !u || typeof u !== "object" || !("value" in u) || u.value === undefined);
  if (!bad.length) return null;
  const [name, u] = bad[0];
  const { line, value, assigns } = uniformLine(s.text, name);
  const more = bad.length > 1 ? ` (and ${bad.length - 1} more: ${bad.slice(1).map(([k]) => k).join(", ")})` : "";
  if (u === undefined || (u && typeof u === "object" && "value" in u)) {
    const params = Object.keys(s.specs).join(", ") || "none";
    return { message: `uniform "${name}" ${u === undefined ? "is" : "has value"} undefined (params: ${params}; misspelt?)${more}`, line };
  }
  const what = u === null ? "null" : typeof u === "object" ? `a bare ${(u as object).constructor?.name ?? "object"}` : `a bare ${typeof u}`;
  // `time.value` is the value of a uniform the shader got: that uniform itself is what to give
  const write = value?.endsWith(".value") ? value.slice(0, -".value".length) : `{ value: ${value ?? "…"} }`;
  // as the file gives it: a key of a uniforms object, or an assignment (`s.uniforms.uSpeed = p.speed` in onBeforeCompile)
  return { message: `uniform "${name}" is ${what}; write ${name}${assigns ? " =" : ":"} ${write}${more}`, line };
}

// ---- loading -----------------------------------------------------------------------------------------------------------

/** One shader file as loaded: its header, params schema, functions and the problems found. */
export class LoadedShader {
  header: ShaderHeader | null = null;
  specs: ShaderParamSpecs = {};
  /** <name>.params.json beside it. */
  fileParams: Record<string, unknown> = {};
  /** Problems of the file itself (import, header, params, exports): any error makes every use the placeholder. */
  problems: ShaderProblem[] = [];
  /** Problems found building or compiling it (a throw, a wrong return value, GLSL errors), once each. */
  runtime: ShaderProblem[] = [];
  build: Build | null = null;
  update: Update | null = null;
  /** The file's text, to find the line a GLSL error came from. */
  text: string | null = null;

  /** `load` is the library's count of loads: a file loaded again gets programs of its own (see keyProgram). */
  constructor(
    readonly path: string,
    readonly load: number,
  ) {}

  get status(): ShaderStatus {
    return shaderStatus([...this.problems, ...this.runtime]);
  }
  get kind(): ShaderKind | null {
    return this.header?.kind ?? null;
  }
  /** The first error of the file, or null when it can be built. */
  get error(): ShaderProblem | null {
    return this.problems.find((p) => p.level === "error") ?? null;
  }
}

/** A material (or pass) built from a shader with one set of params and one base material. */
export interface BuiltShader {
  path: string;
  kind: ShaderKind;
  /** The params it was built with, as data. */
  values: Record<string, ShaderParamValue>;
  /** The params as the build got them (texture params as textures). */
  p: Record<string, unknown>;
  ctx: ShaderContext;
  material: THREE.Material | null;
  pass: ShaderPass | null;
  /** Why it draws as the placeholder, or null. */
  broken: string | null;
  /** path + params: the same GLSL, whatever the base. */
  failKey: string;
  seed: number;
  /** The tick its update() has run to. */
  tick: number;
}

export interface ShaderInfo {
  path: string;
  status: ShaderStatus;
  kind: ShaderKind | null;
  name?: string;
  problems: ShaderProblem[];
}

/** A node's use of a shader, for the inspector: the file's status, its params' specs and the values the node draws with. */
export interface ShaderUseInfo extends ShaderInfo {
  /** Each param's spec, shorthands read as specs. */
  specs: ShaderParamSpecs;
  /** Defaults < <name>.params.json < the node's params. */
  values: Record<string, ShaderParamValue>;
  /** The params <name>.params.json gives. */
  fromFile: string[];
}

function stable(v: unknown): string {
  if (!v || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  return `{${Object.keys(v as object)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
    .join(",")}}`;
}

/** FNV-1a: a seed from a key. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/**
 * Runs fn with Math.random drawing from a generator of its own: a shader's random numbers are the same every run, and
 * do not use up the game's (a run that draws plays the same game as one that does not).
 */
function seeded<T>(seed: number, fn: () => T): T {
  const rng = new Random(seed);
  const saved = Math.random;
  Math.random = () => rng.randf();
  try {
    return fn();
  } finally {
    Math.random = saved;
  }
}

function describe(v: unknown): string {
  if (v === null || v === undefined) return String(v);
  if (typeof v === "object") return typeof (v as Promise<unknown>).then === "function" ? "a Promise (return the material itself; ctx.texture fills textures in later)" : ((v as object).constructor?.name ?? "an object");
  return typeof v;
}

/** The line of the shader file an error's `at` names, when it is in that file. */
function lineIn(path: string, at: string | undefined): Pick<ShaderProblem, "line" | "column"> {
  const m = at?.match(/^(.*):(\d+):(\d+)$/);
  return m && m[1] === path ? { line: Number(m[2]), column: Number(m[3]) } : {};
}

/** The shaders of a game: loaded with it, built per use, swapped in place when a file changes. */
export class ShaderLibrary {
  /** Game time in seconds, shared by every shader; set before every frame from the tree's time. */
  readonly time = { value: 0 };
  /** The drawing buffer's size in pixels; set before every frame. */
  readonly resolution = { value: new THREE.Vector2(1, 1) };
  private loaded = new Map<string, LoadedShader>();
  private built = new Map<string, BuiltShader>();
  /** GLSL that did not compile, by path + params, kept over restarts (three keeps the failed program). */
  private glslFailed = new Map<string, string>();
  /** Built shaders whose GLSL failed during the last render. */
  private failed: BuiltShader[] = [];
  /** Builds since the run started: each build's random numbers come from its own seed, so three's uuids differ. */
  private builds = 0;
  /** Files loaded since the page started, each load numbered. */
  private loads = 0;
  private renderer: THREE.WebGLRenderer | null = null;
  private base: THREE.Material | null = null;

  constructor(private source: GameSource) {}

  /**
   * Uses this renderer's size and catches its GLSL errors (three calls onShaderError instead of logging them), and
   * the errors three throws drawing a shader's material (a uniform with no value, lights: true without the light
   * uniforms, an onBeforeCompile that throws): that draw is left out and the shader is broken from then on.
   */
  attach(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    renderer.debug.onShaderError = (gl, program, vs, fs) => this.shaderError(gl, program, vs, fs);
    // three draws every object through this method of the renderer (its render, shadow maps and passes call it)
    const draw = renderer.renderBufferDirect;
    renderer.renderBufferDirect = (...args: Parameters<THREE.WebGLRenderer["renderBufferDirect"]>) => {
      try {
        draw.apply(renderer, args);
      } catch (e) {
        if (!this.drawError(args[3], e)) throw e;
      }
    };
  }

  private async load(path: string, mod: () => Promise<Record<string, unknown>>): Promise<LoadedShader> {
    const s = new LoadedShader(path, this.loads++);
    const stem = path.replace(SHADER_FILE, "");
    const saved = await this.source.text(`${stem}.params.json`).catch(() => null);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (isPlain(parsed)) s.fileParams = parsed;
        else s.problems.push({ level: "warning", message: `${stem}.params.json must be an object of param values; it is not used` });
      } catch (e) {
        s.problems.push({ level: "warning", message: `${stem}.params.json is not JSON (${(e as Error).message}); it is not used` });
      }
    }
    if (!this.source.files.includes(path)) {
      s.problems.push({ level: "error", message: "there is no such file in the game folder" });
      return s;
    }
    s.text = await this.source.text(path).catch(() => null);
    let m: Record<string, unknown>;
    try {
      m = await mod();
    } catch (e) {
      const { message, at } = locate(e);
      s.problems.push({ level: "error", message: `the shader did not import: ${message}`, ...lineIn(path, at) });
      return s;
    }
    const head = readShaderHeader(m.shader);
    s.header = head.header;
    s.problems.push(...head.problems);
    const params = readShaderParams(m.params);
    s.specs = params.specs;
    s.problems.push(...params.problems);
    if (typeof m.default === "function") s.build = m.default as Build;
    else {
      const kind = s.header?.kind === "screen" ? "a pass, { uniforms, vertexShader, fragmentShader }" : "a THREE.Material";
      s.problems.push({ level: "error", message: `a shader needs \`export default function (p, { time, base, texture, resolution }) { … }\` returning ${kind}` });
    }
    if (m.update !== undefined) {
      if (typeof m.update === "function") s.update = m.update as Update;
      else s.problems.push({ level: "error", message: "update must be a function (material, p, { time, dt })" });
    }
    return s;
  }

  /** Loads every shader the game's scenes declared that is not loaded yet, in a fixed order. */
  async loadDeclared(): Promise<void> {
    for (const path of [...declared].filter((p) => !this.loaded.has(p)).sort()) {
      this.loaded.set(path, await this.load(path, () => this.source.import(path)));
    }
  }

  /** Loads a shader that no scene named (draum check and see look at every shader file); a loaded one as it is. */
  async ensure(path: string): Promise<LoadedShader> {
    const p = normalise(path);
    if (!this.loaded.has(p)) this.loaded.set(p, await this.load(p, () => this.source.import(p)));
    return this.loaded.get(p)!;
  }

  /**
   * Builds a loaded shader with these params on a base material, as a node's use does (and shared with the nodes that
   * use it so), with no node to warn: for draum check and see. Null when the file itself has an error.
   */
  build(path: string, params: Record<string, unknown>, base: THREE.Material | null): BuiltShader | null {
    const s = this.get(path);
    return s.kind && !s.error ? this.use(path, s.kind, params, base, null) : null;
  }

  /** Imports a shader again (its file or params.json changed): its uses build afresh. */
  async reload(path: string): Promise<void> {
    const p = normalise(path);
    if (!this.loaded.has(p)) return;
    this.loaded.set(p, await this.load(p, () => this.source.reimport(p)));
    for (const [k, b] of this.built) if (b.path === p) this.built.delete(k);
    for (const k of this.glslFailed.keys()) if (k.startsWith(`${p}|`)) this.glslFailed.delete(k);
  }

  /** A loaded shader; throws when no scene named it before the game started. */
  get(path: string): LoadedShader {
    const s = this.loaded.get(path);
    if (!s) {
      throw new Error(
        `the shader ${path} was not loaded before the game started: name it in a node's props at the top level of a scene or script file (node(MeshInstance3D, { shader: '${path}' }), an Asset's or MultiMesh3D's materials, or a ScreenEffect), so it loads with the game`,
      );
    }
    return s;
  }

  /** Starts a run: shaders build afresh (a script's change to a shared material stays in its run), time from 0. */
  reset() {
    this.built.clear();
    this.failed = [];
    this.toProbe = [];
    this.builds = 0;
    this.time.value = 0;
  }

  /** The material a mesh draws with: the shader built for this base material and params, or the placeholder. */
  material(path: string, params: Record<string, unknown>, base: THREE.Material | null, user: Node3D | null): THREE.Material {
    const b = this.use(path, "material", params, base, user);
    return b?.material && !b.broken ? b.material : placeholderMaterial();
  }

  /** The pass a ScreenEffect draws with (its `broken` is set when it shows the placeholder instead). */
  pass(path: string, params: Record<string, unknown>, user: Node3D | null): { built: BuiltShader | null; placeholder: ShaderPass } {
    return { built: this.use(path, "screen", params, null, user), placeholder: (this.placeholder ??= withNativeRandom(placeholderPass)) };
  }
  private placeholder: ShaderPass | null = null;

  /** `user` is the node that uses it, warned on; null for check and see, which report the shader's problems. */
  private use(path: string, kind: ShaderKind, params: Record<string, unknown>, base: THREE.Material | null, user: Node3D | null): BuiltShader | null {
    const s = this.get(path);
    const warn = (message: string, line?: number) => {
      user?.tree?._warn(`shader ${path} is broken: ${message}${line ? ` (${path}:${line})` : ""}; it draws as the placeholder (draum check ${path} shows why)`, user);
    };
    const error = s.error;
    if (error) {
      warn(error.message, error.line);
      return null;
    }
    if (s.kind !== kind) {
      // a broken use: draum check fails on it, naming the same node() call
      const how = kind === "screen" ? "it makes a material: give it to a mesh (shader, or an Asset's materials)" : "it is a pass over the frame: use it with node(ScreenEffect, { shader })";
      if (user) user.tree?._warn(`${wrongKind(user._at, user.name || user.type, path, s.kind, user.type, kind)} (${how}); it draws as the placeholder`, user);
      return null;
    }
    const { values, unknown } = resolveShaderParams(s.specs, s.fileParams, params);
    if (unknown.length) {
      const names = Object.keys(s.specs).join(", ") || "none";
      user?.tree?._warn(`shader ${path} has no param${unknown.length > 1 ? "s" : ""} ${unknown.map((u) => `"${u}"`).join(", ")} (its params: ${names}); ${unknown.length > 1 ? "they are" : "it is"} not used`, user);
    }
    const ofBase = base ? `${base.id}` : "-";
    const key = `${path}|${stable(values)}|${ofBase}`;
    let b = this.built.get(key);
    if (!b) {
      // its update() runs from the tick it was made at (check and see draw from tick 0)
      b = this.make(s, kind, values, base, user?.tree?.tick ?? 0);
      this.built.set(key, b);
    }
    if (b.broken) warn(b.broken, s.runtime.find((p) => p.message === b!.broken)?.line);
    else if (user?.tree && this.renderer && !this.probed.has(b)) this.queueProbe(s, b, user, user.tree);
    return b;
  }

  private make(s: LoadedShader, kind: ShaderKind, values: Record<string, ShaderParamValue>, base: THREE.Material | null, tick: number): BuiltShader {
    const path = s.path;
    const failKey = `${path}|${stable(values)}`;
    const ctx: ShaderContext = {
      time: this.time,
      base: null,
      resolution: this.resolution,
      dt: 0,
      texture: (p) => (p === null ? null : textureAt(p, `texture('${p}')`)),
    };
    const b: BuiltShader = { path, kind, values, p: {}, ctx, material: null, pass: null, broken: null, failKey, seed: hash(`${failKey}|${this.builds++}`), tick };
    /** `at`: where the error was thrown (a line of the file when it is in it), or a line of the file. */
    const fail = (message: string, at?: string | number) => {
      b.broken = message;
      if (!s.runtime.some((p) => p.message === message)) s.runtime.push({ level: "error", message, ...(typeof at === "number" ? { line: at } : lineIn(path, at)) });
    };
    seeded(b.seed, () => {
      const p: Record<string, unknown> = { ...values };
      for (const [name, spec] of Object.entries(s.specs)) {
        if (spec.type !== "texture" || values[name] === null) continue;
        try {
          p[name] = textureAt(values[name] as string, `param "${name}"`);
        } catch (e) {
          return fail((e as Error).message);
        }
      }
      b.p = p;
      let out: unknown;
      try {
        if (kind === "material") ctx.base = (base ?? (this.base ??= new THREE.MeshStandardMaterial({ color: "#b8bcc4", roughness: 0.7 }))).clone();
        out = s.build!(p, ctx);
      } catch (e) {
        const { message, at } = locate(e);
        return fail(`the default export threw: ${message}`, at);
      }
      if (kind === "material") {
        if (!(out as THREE.Material)?.isMaterial) return fail(`a material shader's default export must return a THREE.Material, got ${describe(out)}`);
        b.material = out as THREE.Material;
        keyProgram(b.material, s, values);
        // an extended material's own uniforms are known once it is drawn (compile, and draum check, look at them)
        const sm = out as THREE.ShaderMaterial;
        const bad = sm.isShaderMaterial ? uniformProblem(shaderUniforms(sm), s) : null;
        if (bad) return fail(bad.message, bad.line);
      } else {
        const o = out as { uniforms?: unknown; vertexShader?: unknown; fragmentShader?: unknown; defines?: unknown } | null;
        if (!o || typeof o !== "object" || typeof o.fragmentShader !== "string" || (o.vertexShader !== undefined && typeof o.vertexShader !== "string") || (o.uniforms !== undefined && !isPlain(o.uniforms))) {
          return fail(`a screen shader's default export must return { uniforms, vertexShader?, fragmentShader } (what three's ShaderPass takes), got ${describe(out)}`);
        }
        const uniforms = (o.uniforms ?? {}) as Record<string, THREE.IUniform>;
        const bad = uniformProblem(uniforms, s);
        if (bad) return fail(bad.message, bad.line);
        uniforms.tDiffuse ??= { value: null };
        // a ShaderMaterial, so the pass keeps these uniforms (the shared time among them) instead of copying them
        const material = new THREE.ShaderMaterial({
          name: s.header!.name,
          uniforms,
          defines: { ...((o.defines as Record<string, unknown>) ?? {}) },
          vertexShader: (o.vertexShader as string | undefined) ?? COPY_VERTEX,
          fragmentShader: o.fragmentShader,
        });
        b.pass = new ShaderPass(material);
      }
    });
    const failed = this.glslFailed.get(failKey);
    if (failed && !b.broken) fail(failed);
    return b;
  }

  /**
   * A node uses a build no draw has tried yet: it is drawn off screen once the code that made the use has run (the
   * node's mesh has the material by then), before the next tick and frame. See probeBuild.
   */
  private queueProbe(s: LoadedShader, b: BuiltShader, user: Node3D, tree: SceneTree) {
    if (!this.toProbe.length) queueMicrotask(() => this.probeQueued());
    this.toProbe.push({ s, b, user, tree });
  }
  private toProbe: { s: LoadedShader; b: BuiltShader; user: Node3D; tree: SceneTree }[] = [];
  /** Builds an off-screen draw tried: a frame draws them with the same program. */
  private probed = new WeakSet<BuiltShader>();

  private probeQueued() {
    const list = this.toProbe;
    this.toProbe = [];
    for (const { s, b, user, tree } of list) {
      // a reload or a new run made it stale; a node that left the tree probes it when it is used again
      if (b.broken || this.probed.has(b) || this.loaded.get(b.path) !== s || user.tree !== tree) continue;
      asRender(tree, () => this.probeBuild(s, b, user, tree, this.renderer!));
      if (b.broken) this.takeFailures(tree);
    }
  }

  /**
   * Draws a node's build of a shader once, off screen, so a run that draws no frame (a plain `draum run`) finds what
   * only drawing shows, as a frame would: GLSL that does not compile, a throw of three's while it draws (lights: true
   * or fog: true without three's uniforms), a bare or undefined uniform an extended material added, and an update()
   * that throws. A material is drawn on the node's own mesh (skinned or instanced as it is) under the game's lights and
   * fog, so it gets the program the frame draws it with. A broken build draws the placeholder from then on, with the
   * warning. It runs as a draw of the tree (asRender) with update()'s dt 0 (a frame with no tick): the game's state and
   * random numbers are as they would be without it, and Math.random and the clock in onBeforeCompile are the frame's
   * (the tick's render stream, game time), so every run compiles the same program.
   */
  private probeBuild(s: LoadedShader, b: BuiltShader, user: Node3D, tree: SceneTree, r: THREE.WebGLRenderer) {
    const mesh = b.material && drawnWith(user, b.material);
    // not on the node's meshes now: the next use tries it again
    if (b.material && !mesh) return;
    this.probed.add(b);
    const target = b.material ?? b.pass!.material;
    if (s.update) this.update(s, b, s.update, target, tree.time, 0);
    if (b.broken) return;
    const probe = (this.probe ??= compileProbe(r));
    if (!mesh) return runPass(r, b.pass!, probe.frame, probe.target);
    const scene = probe.scene;
    scene.fog = tree.scene.fog;
    // as Engine.draw sets it before every frame
    scene.environment = tree.scene.userData.environment === "studio" ? studioEnvironment(r) : null;
    scene.children = [...frameLights(tree, probe), mesh];
    const { frustumCulled, visible } = mesh;
    const shadows = r.shadowMap;
    const { autoUpdate, needsUpdate } = shadows;
    mesh.frustumCulled = false;
    mesh.visible = true;
    // the shadow maps stay as the game's last frame drew them
    shadows.autoUpdate = shadows.needsUpdate = false;
    try {
      // ready for a frame as tree.prepareRender makes it (a MultiMesh3D uploads its instances and their colours)
      user._preRender?.();
      drawInto(r, probe.target, () => r.render(scene, probe.camera));
    } catch {
      // a throw that is no shader's (drawError takes those): the game's frame meets it too, and reports it
    } finally {
      mesh.frustumCulled = frustumCulled;
      mesh.visible = visible;
      shadows.autoUpdate = autoUpdate;
      shadows.needsUpdate = needsUpdate;
      scene.children = [];
      scene.fog = null;
      scene.environment = null;
    }
    const bad = b.broken ? null : uniformProblem(ownUniforms(r, b.material!), s);
    if (bad) {
      b.broken = bad.message;
      this.failed.push(b);
      if (!s.runtime.some((p) => p.message === bad.message)) s.runtime.push({ level: "error", message: bad.message, line: bad.line });
    }
  }
  private probe: CompileProbe | null = null;

  /**
   * Before a frame: time, resolution, then every built shader's update(), once for each tick since it last ran (with
   * that tick's time and length), or once with dt 0 when no tick ran. One that throws is broken from then on.
   */
  prepare(tree: SceneTree) {
    this.advance(tree.tick, tree.dt, tree.time);
  }

  /**
   * As prepare, at a time of the caller's, in ticks of the game's tick rate (draum check and see draw a shader at
   * the times they are asked for, with no game).
   */
  prepareAt(time: number, tickRate: number) {
    this.advance(Math.round(time * tickRate), 1 / tickRate, time);
  }

  private advance(tick: number, step: number, time: number) {
    this.renderer?.getDrawingBufferSize(this.resolution.value);
    for (const b of this.built.values()) {
      const s = this.loaded.get(b.path);
      const update = s?.update;
      const target = b.material ?? b.pass?.material;
      const from = b.tick;
      b.tick = Math.max(from, tick);
      if (!s || !update || b.broken || !target) continue;
      if (tick <= from) this.update(s, b, update, target, time, 0);
      // the tree's time is tick × dt, so each tick's time here is the one the game had
      else for (let k = from + 1; k <= tick && !b.broken; k++) this.update(s, b, update, target, k === tick ? time : k * step, step);
    }
    this.time.value = time;
  }

  private update(s: LoadedShader, b: BuiltShader, update: Update, target: THREE.Material, time: number, dt: number) {
    this.time.value = time;
    b.ctx.dt = dt;
    try {
      seeded((b.seed ^ Math.round(time * 1000)) >>> 0, () => update(target, b.p, b.ctx));
    } catch (e) {
      // a broken shader: the placeholder from this frame on (takeFailures swaps it in and warns)
      const { message, at } = locate(e);
      b.broken = `update() threw: ${message}`;
      if (!s.runtime.some((p) => p.message === b.broken)) s.runtime.push({ level: "error", message: b.broken, ...lineIn(b.path, at) });
      this.failed.push(b);
    }
  }

  /**
   * renderBufferDirect threw drawing this material: when a shader built it, the shader is broken from now on (the
   * placeholder replaces it after the frame). False when no shader built it (the error is not a shader's).
   */
  private drawError(material: THREE.Material, e: unknown): boolean {
    const hits = [...this.built.values()].filter((b) => (b.material ?? b.pass?.material) === material);
    if (!hits.length) return false;
    const s = this.loaded.get(hits[0].path)!;
    const { message, line } = drawFailure(material, e, s, this.renderer!);
    for (const b of hits) {
      if (b.broken) continue;
      b.broken = message;
      this.failed.push(b);
    }
    if (!s.runtime.some((p) => p.message === message)) s.runtime.push({ level: "error", message, line });
    return true;
  }

  /** three's onShaderError: the GLSL of a material or pass did not compile. Marks what it was built for broken. */
  private shaderError(gl: WebGLRenderingContext, program: WebGLProgram, vs: WebGLShader, fs: WebGLShader) {
    const r = this.renderer!;
    const hit = [...this.built.values()].find((b) => {
      const m = b.material ?? b.pass?.material;
      return !!m && (r.properties.get(m) as { currentProgram?: { program?: WebGLProgram } }).currentProgram?.program === program;
    });
    if (!hit) {
      // not a shader file's: report it as three would
      console.error(`THREE.WebGLProgram: Shader Error\n${gl.getProgramInfoLog(program) ?? ""}\n${gl.getShaderInfoLog(vs) ?? ""}\n${gl.getShaderInfoLog(fs) ?? ""}`);
      return;
    }
    const s = this.loaded.get(hit.path)!;
    const { message, line } = glslFailure(gl, program, vs, fs, s.text);
    this.glslFailed.set(hit.failKey, message);
    for (const b of this.built.values()) {
      if (b.failKey !== hit.failKey || b.broken) continue;
      b.broken = message;
      this.failed.push(b);
    }
    if (!s.runtime.some((p) => p.message === message)) s.runtime.push({ level: "error", message, line });
  }

  /**
   * After a frame: materials whose GLSL failed in it are replaced by the placeholder in the scene, with a warning.
   * True when there were any (the frame is drawn again).
   */
  takeFailures(tree: SceneTree): boolean {
    if (!this.failed.length) return false;
    const failed = this.failed;
    this.failed = [];
    const bad = new Set(failed.map((b) => b.material).filter((m): m is THREE.Material => !!m));
    const swap = (m: THREE.Material) => (bad.has(m) ? placeholderMaterial() : m);
    if (bad.size) {
      tree.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
      });
    }
    for (const b of failed) {
      const line = this.loaded.get(b.path)?.runtime.find((p) => p.message === b.broken)?.line;
      tree._warn(`shader ${b.path} is broken: ${b.broken}${line ? ` (${b.path}:${line})` : ""}; it draws as the placeholder (draum check ${b.path} shows why)`);
    }
    return true;
  }

  /** A node's use of a loaded shader with these params (null when it is not loaded): what the inspector shows. */
  describe(path: string, params: Record<string, unknown>): ShaderUseInfo | null {
    const s = this.loaded.get(path);
    if (!s) return null;
    return {
      path,
      status: s.status,
      kind: s.kind,
      name: s.header?.name,
      problems: [...s.problems, ...s.runtime],
      specs: s.specs,
      values: resolveShaderParams(s.specs, s.fileParams, params).values,
      fromFile: Object.keys(s.fileParams).filter((k) => k in s.specs),
    };
  }

  /** Every loaded shader and its status. */
  statuses(): ShaderInfo[] {
    return [...this.loaded.values()].map((s) => ({
      path: s.path,
      status: s.status,
      kind: s.kind,
      name: s.header?.name,
      problems: [...s.problems, ...s.runtime],
    }));
  }
}

/**
 * Why a program did not compile or link, from its logs: the first GLSL error, the text of its line, and the line of
 * the shader file (`text`) that has that text.
 */
export function glslFailure(gl: WebGLRenderingContext, program: WebGLProgram, vs: WebGLShader, fs: WebGLShader, text: string | null): { message: string; line?: number } {
  const errors = [
    ...glslErrors("vertex", gl.getShaderInfoLog(vs) ?? "", gl.getShaderSource(vs) ?? "", text),
    ...glslErrors("fragment", gl.getShaderInfoLog(fs) ?? "", gl.getShaderSource(fs) ?? "", text),
  ];
  const first = errors[0];
  const message = first
    ? `the ${first.stage} GLSL does not compile: ${first.message}${first.code ? ` in \`${first.code}\`` : ""}${errors.length > 1 ? ` (and ${errors.length - 1} more)` : ""}`
    : `the GLSL does not link: ${(gl.getProgramInfoLog(program) ?? "").trim() || "no log"}`;
  return { message, line: first?.line };
}

/**
 * Gives a material that extends its base (an onBeforeCompile) a program key of its own. three keys such a program by
 * onBeforeCompile's source, which says nothing of values the function puts in the GLSL (params, constants of the
 * module), and InstancedMesh2 wraps onBeforeCompile while it draws, so every extended material drawn by one would
 * share one program. The key is the shader file, which load of it (a file loaded again after a change gets new
 * programs, not the ones three kept, even one that did not compile) and its params with the function's source, or
 * the shader's own customProgramCacheKey when it has one.
 */
function keyProgram(m: THREE.Material, s: LoadedShader, values: Record<string, ShaderParamValue>) {
  const proto = THREE.Material.prototype;
  if (m.onBeforeCompile === proto.onBeforeCompile) return;
  const file = `draum:${s.path}#${s.load}`;
  const own = m.customProgramCacheKey;
  if (own !== proto.customProgramCacheKey) {
    m.customProgramCacheKey = function (this: THREE.Material) {
      return `${file}|${own.call(this)}`;
    };
    return;
  }
  const key = `${file}|${stable(values)}|${m.onBeforeCompile.toString()}`;
  m.customProgramCacheKey = () => key;
}

/**
 * Why three threw drawing a shader's material: the thrown error, with the likely cause when the material shows one
 * (lights: true without three's light uniforms, a bare uniform or one whose value is undefined, fog: true without the
 * fog uniforms) and the line of the file it is on; else the line of the file the error came from.
 */
export function drawFailure(m: THREE.Material, e: unknown, s: Pick<LoadedShader, "path" | "text" | "specs">, r: THREE.WebGLRenderer): { message: string; line?: number } {
  const { message: thrown, at } = locate(e);
  const sm = m as THREE.ShaderMaterial;
  // a ShaderMaterial's own; an extended material's as its onBeforeCompile left them
  const uniforms: Record<string, THREE.IUniform | undefined> = sm.isShaderMaterial ? (sm.uniforms ?? {}) : ((r.properties.get(m) as { uniforms?: Record<string, THREE.IUniform> }).uniforms ?? {});
  // the file's lines with comments left out
  const lines = (s.text?.split("\n") ?? []).map((l) => (/^\s*(\/\*|\*)/.test(l) ? "" : l.replace(/\/\/.*$/, "")));
  const lineOf = (re: RegExp) => {
    const i = lines.findIndex((l) => re.test(l));
    return i >= 0 ? i + 1 : undefined;
  };
  const lacks = (lib: Record<string, unknown>) => Object.keys(lib).some((k) => !uniforms[k]);
  const unset = uniformProblem(uniforms, s);
  let why: string | null = null;
  let line: number | undefined;
  if (sm.isShaderMaterial && sm.lights && lacks(THREE.UniformsLib.lights)) {
    why = "lights: true needs three's light uniforms: make the uniforms with THREE.UniformsUtils.merge([THREE.UniformsLib.lights, { … }])";
    line = lineOf(/\blights\s*:\s*true\b/);
  } else if (unset) {
    why = unset.message;
    line = unset.line;
  } else if (sm.isShaderMaterial && sm.fog && lacks(THREE.UniformsLib.fog)) {
    why = "fog: true needs three's fog uniforms: make the uniforms with THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { … }])";
    line = lineOf(/\bfog\s*:\s*true\b/);
  }
  const own = lineIn(s.path, at).line;
  return { message: why ? `${why}; drawing it threw ${thrown}` : `drawing it threw ${thrown}`, line: line ?? own };
}
