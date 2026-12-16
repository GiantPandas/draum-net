import { InstancedMesh2 } from "@three.ez/instanced-mesh";
import * as THREE from "three";
import type { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { Asset, declareAsset, type LoadedAsset } from "./assets.js";
import { EffectStack, ScreenEffect } from "./effects.js";
import type { Engine } from "./engine.js";
import { asEngineUntilDone } from "./harness/context.js";
import { natives } from "./harness/natives.js";
import { texturesLoaded } from "./literals.js";
import { MultiMesh3D } from "./multimesh.js";
import { builtinOf, isScene, node, Node3D, type NodeClass, type Scene } from "./node.js";
import { gradient, MeshInstance3D } from "./nodes.js";
import type { SceneImport } from "../node/scene-source.js";
import type { CameraSpec } from "./page.js";
import {
  coerceParam,
  paramSpecText,
  PREVIEW_MESHES,
  resolveShaderParams,
  shaderStatus,
  type ShaderKind,
  type ShaderParamSpec,
  type ShaderParamValue,
  type ShaderProblem,
  type ShaderStatus,
} from "./shader-format.js";
import {
  drawInto,
  floatTarget,
  glslFailure,
  materialShaders,
  ownUniforms,
  placeholderMaterial,
  runPass,
  shaderFor,
  uniformProblem,
  wrongKind,
  type BuiltShader,
  type LoadedShader,
  type ShaderLibrary,
} from "./shaders.js";

/**
 * draum check and see on shader files, in the game page: each shader is built with its params (its defaults and
 * params.json, each number param at its min and max, and as every scene node uses it), drawn so WebGL compiles it,
 * and looked at: GLSL errors, a preview that draws nothing or NaN, and a material on skinned or instanced parts whose
 * vertex shader does not skin or instance them. `see` draws it at given times on a mesh under neutral lights, or a
 * screen shader over a test scene.
 */

/** A node of a scene that draws with a shader (the scene made once, nothing run). */
export interface ShaderSite {
  shader: string;
  /** The node() call that made it (`scenes/level1.scene.js:40:3`). */
  at: string;
  /** Its name, or its type when it has none. */
  node: string;
  /** Its built-in type, and its script class when it has one. */
  type: string;
  script?: string;
  params: Record<string, unknown>;
  /** The asset whose parts it draws (Asset, MultiMesh3D). */
  src?: string;
  /** The parts of the asset the shader draws, and which are skinned. */
  parts: { name: string; skinned: boolean }[];
  /** MultiMesh3D: drawn instanced. */
  instanced: boolean;
}

export interface ShaderReport {
  path: string;
  kind: ShaderKind | null;
  name?: string;
  tags: string[];
  status: ShaderStatus;
  /** What loading, building, compiling and drawing it found (the CLI adds the static check's). */
  problems: ShaderProblem[];
  /** Each param, its value with params.json over the default, and whether params.json gave it. */
  params: { name: string; spec: ShaderParamSpec; value: ShaderParamValue; fromFile: boolean }[];
  /** The uniforms the shader's material has of its own (not three's), their GLSL types, and what the engine feeds. */
  uniforms: { name: string; type: string; note?: string }[];
  /** The compiled GLSL (after three's includes), in characters, per thing it was drawn on. */
  programs: { on: string; vertex: number; fragment: number }[];
  /** Each set of params it was built with, and the error when it broke. */
  builds: { label: string; error: string | null }[];
  uses: ShaderSite[];
  /** The defaults drawn on a sphere (material) or over the test scene (screen), in a float target. */
  preview: { drawn: number; nan: number; uniform: boolean } | null;
}

// ---- the scenes' uses ----------------------------------------------------------------------------------------------

interface Site extends ShaderSite {
  /** MeshInstance3D: its geometry and material (the base). */
  mesh?: THREE.BufferGeometry | null;
  base?: THREE.Material | THREE.Material[] | null;
  loaded?: LoadedAsset;
  /** Asset and MultiMesh3D: which part materials this site's shader replaces. */
  draws?: (mesh: THREE.Mesh, material: THREE.Material) => boolean;
}

/**
 * Every node that draws with a shader: each node of every scene (made once, nothing run), and each node() call of the
 * game's scripts that names one as a literal, wherever it is. Once per node() call and params.
 */
async function sitesOf(engine: Engine): Promise<Site[]> {
  const out = new Map<string, Site>();
  for (const [scenePath, scene] of engine.scenes) {
    let made: Node3D;
    try {
      made = scene.instantiate();
    } catch {
      continue; // check reports the scene's error
    }
    made.traverse((o) => {
      if (o instanceof Node3D) collect(engine, o, o._at ?? scenePath, out);
    });
  }
  // a call a scene made is checked as the scene made it (its props written as code too)
  const made = new Set([...out.values()].map((s) => s.at));
  for (const use of await scriptUses(engine)) if (!made.has(use.at)) collect(engine, use.made, use.at, out, use.script);
  return [...out.values()];
}

/** The sites of one node: its shader, or the shaders its `materials` put on the asset's parts. */
function collect(engine: Engine, o: Node3D, at: string, out: Map<string, Site>, script = o.constructor.name !== o.type ? o.constructor.name : undefined) {
  const named = { node: o.name || o.type, type: o.type, script };
  const add = (shader: string, params: Record<string, unknown>, extra: Partial<Site>) => {
    const key = `${shader}|${at}|${JSON.stringify(params)}`;
    const have = out.get(key);
    if (have) {
      for (const p of extra.parts ?? []) if (!have.parts.some((q) => q.name === p.name)) have.parts.push(p);
      return;
    }
    out.set(key, { shader, at, ...named, params, parts: [], instanced: false, ...extra });
  };
  if (o instanceof MeshInstance3D && o.shader) add(o.shader, o.params, { mesh: o.mesh, base: o.material });
  else if (o instanceof ScreenEffect && o.shader) add(o.shader, o.params, {});
  else if (o instanceof Asset || o instanceof MultiMesh3D) {
    let m;
    let loaded: LoadedAsset;
    try {
      m = materialShaders(o.materials, o.constructor.name);
      loaded = engine.assets.get(o.src, o.params);
    } catch {
      return;
    }
    if (!Object.keys(m).length || loaded.status === "broken") return;
    const shaders = m;
    loaded.result.root.traverse((p) => {
      const mesh = p as THREE.Mesh;
      if (!mesh.isMesh) return;
      for (const mat of [mesh.material].flat()) {
        const use = shaderFor(shaders, mesh.name, mat.name);
        if (!use) continue;
        const shader = use.shader;
        add(shader, use.params ?? {}, {
          src: loaded.src,
          loaded,
          instanced: o instanceof MultiMesh3D,
          parts: [{ name: mesh.name || mat.name || "(unnamed)", skinned: !!(mesh as THREE.SkinnedMesh).isSkinnedMesh }],
          draws: (me, ma) => shaderFor(shaders, me.name, ma.name)?.shader === shader,
        });
      }
    });
  }
}

/** The built-in node types that draw with a shader, as draum exports them. */
const SHADER_NODES: Record<string, NodeClass> = { MeshInstance3D, ScreenEffect, Asset, MultiMesh3D };

/** How long check waits for a script no scene imported to load (its top-level await may wait for what never comes). */
const SCRIPT_LOAD_MS = 2000;

/**
 * The node() calls of the game's scripts (and scene files) whose props name a shader as a literal (`shader`, or an
 * Asset's or MultiMesh3D's `materials`), anywhere in the file: a bullet a method makes is a use too. Each is made from
 * its call's literal props (props written as code are left out) and named by the call's file:line:col, as a scene's
 * node is. A class the file keeps to itself is made as the built-in type it extends, named by the class. A file whose
 * import throws (the game reports that where it imports the file), or that has not loaded after SCRIPT_LOAD_MS, is left
 * out.
 */
async function scriptUses(engine: Engine): Promise<{ at: string; made: Node3D; script?: string }[]> {
  // the scene codec's parser, loaded only for check
  const { outline } = await import("../node/scene-source.js");
  // A file no scene imported runs its module code here, after check's run, with the game not ticking: as the engine,
  // so a top-level await on fetch or a timer gets the browser's (game code would wait for a tick to deliver them).
  const importOnce = async (path: string): Promise<Record<string, unknown> | null> => {
    let timer = 0;
    try {
      return await asEngineUntilDone(() =>
        Promise.race([engine.source.import(path), new Promise<null>((resolve) => (timer = natives.setTimeout(() => resolve(null), SCRIPT_LOAD_MS)))]),
      );
    } catch {
      return null;
    } finally {
      natives.clearTimeout(timer);
    }
  };
  // once per file: a file that does not load is waited for once
  const loads = new Map<string, Promise<Record<string, unknown> | null>>();
  const load = (path: string) => {
    if (!loads.has(path)) loads.set(path, importOnce(path));
    return loads.get(path)!;
  };
  const calls: { at: string; scene: Scene; script?: string }[] = [];
  for (const file of engine.source.files) {
    if (!/\.m?js$/.test(file) || /\.(shader|asset)\.m?js$/.test(file) || /\.test\.m?js$/.test(file) || file.startsWith("playtests/")) continue;
    const text = await engine.source.text(file);
    if (text === null) continue;
    const o = outline(text, file);
    for (const call of Object.values(o.calls)) {
      const props = Object.fromEntries(call.props.entries.filter((e) => e.value !== undefined).map((e) => [e.key, e.value]));
      if (typeof props.shader !== "string" && props.materials === undefined) continue;
      // a class draum exports, or one a game file exports (this file's own when the name is not imported)
      const from = call.type.import;
      let type: unknown;
      let script: string | undefined;
      if (from?.from === "draum") type = SHADER_NODES[from.imported];
      else if (call.type.name && (!from || from.path)) {
        const mod = await load(from?.path ?? file);
        if (!mod) continue;
        type = mod[from?.imported ?? call.type.name];
        if (type === undefined && !from) {
          type = await builtinBase(text, file, call.type.name, o.imports, load);
          script = call.type.name;
        }
      }
      if (!(typeof type === "function" && type.prototype instanceof Node3D) && !isScene(type)) continue;
      try {
        // node() declares the shaders and assets the props name, so they load below
        calls.push({ at: `${file}:${call.id}`, scene: node(type as NodeClass, props), script });
      } catch {
        // a prop node() refuses: the call reports it when it runs
      }
    }
  }
  await engine.assets.loadDeclared();
  const out: { at: string; made: Node3D; script?: string }[] = [];
  for (const { at, scene, script } of calls) {
    try {
      out.push({ at, made: scene.instantiate(), script });
    } catch {
      // as above: the call reports it when it runs
    }
  }
  return out;
}

/**
 * The built-in node type a class of a game file extends when the file does not export it (`class Shell extends
 * MeshInstance3D`), read from the file's text: through the file's own classes to an import of draum's or of a game
 * file's class, or to a class the file exports.
 */
async function builtinBase(
  text: string,
  file: string,
  name: string,
  imports: SceneImport[],
  load: (path: string) => Promise<Record<string, unknown> | null>,
): Promise<NodeClass | undefined> {
  const acorn = await import("acorn");
  type N = import("acorn").Node & Record<string, any>;
  const supers = new Map<string, N | null>();
  for (const st of (acorn.parse(text, { ecmaVersion: "latest", sourceType: "module" }) as N).body as N[]) {
    const d: N | null = st.type === "ExportNamedDeclaration" || st.type === "ExportDefaultDeclaration" ? st.declaration : st;
    if (d?.type === "ClassDeclaration" && d.id) supers.set(d.id.name, d.superClass);
  }
  const imported = new Map(imports.flatMap((i) => i.names.map((n) => [n.local, { from: i.from, path: i.path, name: n.imported }] as const)));
  const seen = new Set<string>();
  for (let n = name; !seen.has(n); ) {
    seen.add(n);
    const sup = supers.get(n);
    if (sup?.type !== "Identifier") return undefined;
    n = sup.name;
    const imp = imported.get(n);
    if (imp?.from === "draum") return SHADER_NODES[imp.name];
    const cls = imp ? imp.path && (await load(imp.path))?.[imp.name] : (await load(file))?.[n];
    if (typeof cls === "function") return builtinOf(cls);
    if (imp) return undefined;
  }
  return undefined;
}

const publicSite = ({ shader, at, node, type, script, params, src, parts, instanced }: Site): ShaderSite => ({ shader, at, node, type, script, params, src, parts, instanced });

/** `scenes/x.scene.js:12:3 Name (Script: Type)` */
export function siteText(s: ShaderSite): string {
  return `${s.at} ${s.node}${s.script ? ` (${s.script}: ${s.type})` : s.node !== s.type ? ` (${s.type})` : ""}`;
}

// ---- drawing -------------------------------------------------------------------------------------------------------------

/** three's program for a material (the wrapper it keeps in its properties). */
interface Program {
  program: WebGLProgram;
  vertexShader: WebGLShader;
  fragmentShader: WebGLShader;
  diagnostics?: { runnable: boolean };
}

const programOf = (r: THREE.WebGLRenderer, m: THREE.Material) => (r.properties.get(m) as { currentProgram?: Program }).currentProgram ?? null;

/** Records the program each part is drawn with (per material, for parts with several). */
function capture(o: THREE.Object3D, r: THREE.WebGLRenderer, into: Map<THREE.Object3D, Map<THREE.Material, Program>>) {
  const own = o.onAfterRender;
  o.onAfterRender = function (renderer, scene, camera, geometry, material, group) {
    const p = programOf(r, material);
    if (p) {
      if (!into.has(o)) into.set(o, new Map());
      into.get(o)!.set(material, p);
    }
    own.call(this, renderer, scene, camera, geometry, material, group);
  };
}

function pixels(r: THREE.WebGLRenderer, t: THREE.WebGLRenderTarget): Float32Array {
  const px = new Float32Array(t.width * t.height * 4);
  r.readRenderTargetPixels(t, 0, 0, t.width, t.height, px);
  return px;
}

/** What a frame read back shows: the share of pixels drawn (not transparent black), NaN pixels, one colour all over. */
function look(px: Float32Array): { drawn: number; nan: number; uniform: boolean } {
  let drawn = 0;
  let nan = 0;
  let uniform = true;
  for (let i = 0; i < px.length; i += 4) {
    const [a, b, c, d] = [px[i], px[i + 1], px[i + 2], px[i + 3]];
    if (Number.isNaN(a) || Number.isNaN(b) || Number.isNaN(c) || Number.isNaN(d)) nan++;
    if (a !== 0 || b !== 0 || c !== 0 || d !== 0) drawn++;
    if (uniform && !(Object.is(a, px[0]) && Object.is(b, px[1]) && Object.is(c, px[2]) && Object.is(d, px[3]))) uniform = false;
  }
  const n = px.length / 4;
  return { drawn: drawn / n, nan, uniform };
}

function neutralLights(): THREE.Group {
  const g = new THREE.Group();
  g.name = "preview-lights";
  const key = new THREE.DirectionalLight("#ffffff", 2.2);
  key.position.set(3, 5, 4);
  const rim = new THREE.DirectionalLight("#dfe8ff", 0.8);
  rim.position.set(-4, 3, -4);
  g.add(new THREE.HemisphereLight("#ffffff", "#3a3d42", 1.0), key, rim);
  return g;
}

const MESHES: Record<(typeof PREVIEW_MESHES)[number], () => THREE.BufferGeometry> = {
  sphere: () => new THREE.SphereGeometry(1, 96, 48),
  // flat on the ground (XZ), as a game's water or floor is, with vertices enough for waves
  plane: () => new THREE.PlaneGeometry(4, 4, 128, 128).rotateX(-Math.PI / 2),
  box: () => new THREE.BoxGeometry(1.6, 1.6, 1.6, 16, 16, 16),
  knot: () => new THREE.TorusKnotGeometry(0.8, 0.28, 256, 32),
};
const MESH_NAMES: Record<string, string> = { sphere: "a sphere", plane: "a plane", box: "a box", knot: "a torus knot" };

/** Points a camera at an object from the front, right and above, so it fills the view. */
function frameOn(cam: THREE.PerspectiveCamera, o: THREE.Object3D, aspect: number) {
  o.updateMatrixWorld(true);
  const sphere = new THREE.Box3().setFromObject(o).getBoundingSphere(new THREE.Sphere());
  const r = Math.max(sphere.radius, 1e-3);
  const fov = (cam.fov * Math.PI) / 180;
  const fit = Math.min(fov, 2 * Math.atan(Math.tan(fov / 2) * aspect));
  const dist = (r / Math.sin(fit / 2)) * 1.05;
  cam.aspect = aspect;
  cam.near = dist / 100;
  cam.far = dist * 10;
  cam.position.copy(sphere.center).addScaledVector(new THREE.Vector3(0.55, 0.5, 1).normalize(), dist);
  cam.lookAt(sphere.center);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
}

function useCamera(cam: THREE.PerspectiveCamera, spec: CameraSpec, aspect: number) {
  cam.fov = spec.fov ?? cam.fov;
  cam.aspect = aspect;
  cam.near = 0.05;
  cam.far = 2000;
  cam.position.set(...spec.position);
  cam.lookAt(new THREE.Vector3(...spec.target));
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
}

let checker: THREE.Texture | null = null;
function checkerTexture(): THREE.Texture {
  if (checker) return checker;
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      g.fillStyle = (x + y) % 2 ? "#5d6066" : "#c9ccd1";
      g.fillRect(x * 32, y * 32, 32, 32);
    }
  }
  checker = new THREE.CanvasTexture(c);
  checker.colorSpace = THREE.SRGBColorSpace;
  checker.magFilter = THREE.NearestFilter;
  return checker;
}

/** The scene screen shaders are previewed over: a checker floor, five coloured shapes, sky, sun and shadows. */
function testScene(centre: THREE.Object3D | null): { scene: THREE.Scene; camera: THREE.PerspectiveCamera } {
  const scene = new THREE.Scene();
  scene.background = gradient("#7fb2e5", "#dfe9f2");
  const sun = new THREE.DirectionalLight("#fff4e0", 2.4);
  sun.position.set(4, 8, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 30 });
  scene.add(new THREE.HemisphereLight("#dfefff", "#5c5145", 1.1), sun);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 12).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.9 }));
  floor.receiveShadow = true;
  scene.add(floor);
  const shapes: [THREE.BufferGeometry, string, [number, number, number]][] = centre
    ? []
    : [
        [new THREE.BoxGeometry(1, 1, 1), "#d9483b", [-1.9, 0.5, 0]],
        [new THREE.SphereGeometry(0.7, 48, 24), "#4caf50", [0, 0.7, 0.4]],
        [new THREE.TorusKnotGeometry(0.45, 0.16, 128, 16), "#3b6fd9", [1.9, 0.8, -0.2]],
        [new THREE.ConeGeometry(0.45, 0.9, 32), "#f2c230", [-0.7, 0.45, -1.7]],
        [new THREE.CylinderGeometry(0.4, 0.4, 0.8, 32), "#f2f2f2", [1, 0.4, 1.5]],
      ];
  for (const [geo, color, at] of shapes) {
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.45 }));
    m.position.set(...at);
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
  }
  if (centre) scene.add(centre);
  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.05, 200);
  camera.position.set(0, 3.2, 6.5);
  camera.lookAt(0, 0.5, 0);
  return { scene, camera };
}

// ---- reading programs --------------------------------------------------------------------------------------------------

const GL_TYPES: Record<number, string> = {
  0x1406: "float",
  0x8b50: "vec2",
  0x8b51: "vec3",
  0x8b52: "vec4",
  0x1404: "int",
  0x8b53: "ivec2",
  0x8b54: "ivec3",
  0x8b55: "ivec4",
  0x1405: "uint",
  0x8b56: "bool",
  0x8b5a: "mat2",
  0x8b5b: "mat3",
  0x8b5c: "mat4",
  0x8b5e: "sampler2D",
  0x8b5f: "sampler3D",
  0x8b60: "samplerCube",
  0x8b62: "sampler2DShadow",
  0x8dc1: "sampler2DArray",
};

function uniformsOf(r: THREE.WebGLRenderer, m: THREE.Material, p: Program, lib: ShaderLibrary): ShaderReport["uniforms"] {
  const gl = r.getContext();
  const active: { name: string; type: string }[] = [];
  const n = gl.getProgramParameter(p.program, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < n; i++) {
    const u = gl.getActiveUniform(p.program, i);
    if (u) active.push({ name: u.name.replace(/\[0\]$/, ""), type: GL_TYPES[u.type] ?? `0x${u.type.toString(16)}` });
  }
  return Object.entries(ownUniforms(r, m)).map(([name, u]) => {
    const a = active.find((x) => x.name === name) ?? active.find((x) => x.name.startsWith(`${name}.`) || x.name.startsWith(`${name}[`));
    const type = a ? (a.name === name ? a.type : "struct or array") : "unused";
    const note = u === lib.time ? "game time" : u === lib.resolution ? "view size in pixels" : name === "tDiffuse" && (m as THREE.ShaderMaterial).isShaderMaterial ? "the frame so far" : undefined;
    return { name, type, note };
  });
}

const count = (s: string, re: RegExp) => s.match(re)?.length ?? 0;

/** Whether a compiled vertex shader skins: skinWeight is used, not only declared (three declares it for skinned meshes). */
function skins(vertex: string): boolean {
  return count(vertex, /\bskinWeight\b/g) > count(vertex, /\battribute\s+vec4\s+skinWeight\s*;/g);
}

/** Whether a compiled vertex shader instances as InstancedMesh2 needs: it fetches each instance's matrix and uses it. */
function instances(vertex: string): boolean {
  const fetches = /\binstanceMatrix\s*=\s*getInstancedMatrix\s*\(\s*\)/.test(vertex);
  const declared = count(vertex, /\battribute\s+mat4\s+instanceMatrix\s*;/g) + count(vertex, /\bmat4\s+instanceMatrix\s*=/g);
  return fetches && count(vertex, /\binstanceMatrix\b/g) > declared;
}

// ---- check ---------------------------------------------------------------------------------------------------------------

/** The time the check draws shaders at (and runs update() for): as `see` draws them by default. */
const CHECK_TIME = 1;

function paramRows(s: LoadedShader): ShaderReport["params"] {
  const { values } = resolveShaderParams(s.specs, s.fileParams);
  return Object.entries(s.specs).map(([name, spec]) => ({ name, spec, value: values[name], fromFile: Object.hasOwn(s.fileParams, name) }));
}

/** params.json beside the shader: names it does not have, and values the shader would not get as written. */
function fileParamProblems(s: LoadedShader): ShaderProblem[] {
  const file = `${s.path.replace(/\.shader\.m?js$/, "")}.params.json`;
  const out: ShaderProblem[] = [];
  for (const [name, given] of Object.entries(s.fileParams)) {
    const spec = s.specs[name];
    if (!spec) {
      out.push({ level: "warning", message: `${file} has "${name}", which is not a param of the shader (its params: ${Object.keys(s.specs).join(", ") || "none"}); it is not used` });
      continue;
    }
    const got = coerceParam(spec, given);
    if (JSON.stringify(got) !== JSON.stringify(given)) out.push({ level: "warning", message: `${file}: ${name} ${JSON.stringify(given)} does not fit the param (${paramSpecText(spec)}); the shader gets ${JSON.stringify(got)}` });
  }
  return out;
}

interface Variant {
  label: string;
  /** How the label reads in a problem: "with speed = 5 (its max)". */
  how: string;
  params: Record<string, unknown>;
  site?: Site;
}

function variantsOf(s: LoadedShader, sites: Site[]): Variant[] {
  const out: Variant[] = [{ label: "defaults", how: "", params: {} }];
  const keys = new Set([JSON.stringify(resolveShaderParams(s.specs, s.fileParams).values)]);
  for (const [name, spec] of Object.entries(s.specs)) {
    if (spec.type !== "number" && spec.type !== "int") continue;
    for (const end of ["min", "max"] as const) {
      const v = spec[end];
      if (v === undefined) continue;
      const key = JSON.stringify(resolveShaderParams(s.specs, s.fileParams, { [name]: v }).values);
      if (keys.has(key)) continue;
      keys.add(key);
      out.push({ label: `${name} ${v} (${end})`, how: `with ${name} = ${v} (its ${end})`, params: { [name]: v } });
    }
  }
  // every use: its params, its base materials, the parts it draws on (skinned, instanced)
  for (const site of sites) {
    out.push({ label: `as ${siteText(site)}`, how: `as ${siteText(site)} uses it${Object.keys(site.params).length ? ` (params ${JSON.stringify(site.params)})` : ""}`, params: site.params, site });
  }
  return out;
}

/** Checks each shader file (paths from the game folder); shaders no scene names are loaded for it. */
export async function checkShaders(engine: Engine, paths: string[]): Promise<ShaderReport[]> {
  const lib = engine.shaders;
  const r = engine.renderer;
  const all = await sitesOf(engine);
  const out: ShaderReport[] = [];
  for (const path of paths) {
    const s = await lib.ensure(path);
    const sites = all.filter((x) => x.shader === s.path);
    const rep: ShaderReport = {
      path: s.path,
      kind: s.kind,
      name: s.header?.name,
      tags: s.header?.tags ?? [],
      status: "ok",
      problems: [...s.problems],
      params: [],
      uniforms: [],
      programs: [],
      builds: [],
      uses: sites.map(publicSite),
      preview: null,
    };
    out.push(rep);
    if (!s.error) await checkOne(engine, s, sites, rep, r);
    rep.status = shaderStatus(rep.problems);
  }
  return out;
}

async function checkOne(engine: Engine, s: LoadedShader, sites: Site[], rep: ShaderReport, r: THREE.WebGLRenderer | null) {
  const lib = engine.shaders;
  rep.params = paramRows(s);
  rep.problems.push(...fileParamProblems(s));
  const problem = (p: ShaderProblem) => {
    if (!rep.problems.some((q) => q.message === p.message)) rep.problems.push(p);
  };
  const lineOf = (message: string) => [...s.problems, ...s.runtime].find((p) => p.message === message);
  /** A build or compile error: as it is for the defaults, with how it was built for the others (once per message). */
  const broke = (v: Variant, message: string, line?: number, column?: number) => {
    const seen = rep.builds.some((b) => b.error === message);
    rep.builds.push({ label: v.label, error: message });
    if (!seen) problem({ level: "error", message: v.how ? `${v.how}: ${message}` : message, line, column });
  };
  // the scenes' uses: a node that needs the other kind, params the shader does not have
  const usable: Site[] = [];
  for (const site of sites) {
    const needs: ShaderKind = site.type === "ScreenEffect" ? "screen" : "material";
    if (needs !== s.kind) {
      // the node draws the placeholder: a broken use, so check fails
      problem({ level: "error", message: wrongKind(site.at, site.node, s.path, s.kind, site.type, needs) });
      continue;
    }
    const unknown = Object.keys(site.params).filter((k) => !(k in s.specs));
    if (unknown.length) problem({ level: "warning", message: `${siteText(site)} gives it ${unknown.map((u) => `"${u}"`).join(", ")}, which ${unknown.length > 1 ? "are not params" : "is not a param"} of the shader (its params: ${Object.keys(s.specs).join(", ") || "none"})` });
    usable.push(site);
  }
  const variants = variantsOf(s, usable);
  // build every variant first (a throw shows here), then update() as before a frame, then draw each so WebGL compiles it
  const built = variants.map((v) => ({ v, probe: probeFor(lib, r, s, v) }));
  lib.prepareAt(CHECK_TIME, engine.header.tickRate);
  await texturesLoaded();
  let frame: THREE.WebGLRenderTarget | null = null;
  let scratch: THREE.WebGLRenderTarget | null = null;
  try {
    for (const { v, probe } of built) {
      try {
        const bad = probe.pieces.find((p) => p.b.broken);
        if (bad) {
          const at = lineOf(bad.b.broken!);
          broke(v, bad.b.broken!, at?.line, at?.column);
          continue;
        }
        if (!r) {
          rep.builds.push({ label: v.label, error: null });
          continue;
        }
        const progs = new Map<THREE.Object3D, Map<THREE.Material, Program>>();
        let shot: Float32Array | null = null;
        if (s.kind === "screen") {
          const pass = probe.pieces[0].b.pass!;
          if (!frame || !scratch) {
            const t = testScene(null);
            t.camera.aspect = 16 / 9;
            t.camera.updateProjectionMatrix();
            frame = floatTarget(r, 160, 90);
            scratch = floatTarget(r, 160, 90);
            drawInto(r, frame, () => r.render(t.scene, t.camera));
          }
          runPass(r, pass, frame, scratch);
          const p = programOf(r, pass.material);
          if (p) progs.set(probe.root, new Map([[pass.material, p]]));
          if (v.label === "defaults") shot = pixels(r, scratch);
        } else {
          const scene = new THREE.Scene();
          scene.add(neutralLights(), probe.root);
          probe.root.traverse((o) => {
            o.frustumCulled = false;
            capture(o, r, progs);
          });
          const cam = new THREE.PerspectiveCamera(40, 1, 0.01, 100);
          frameOn(cam, probe.root, 1);
          const size = v.label === "defaults" ? 128 : 32;
          const t = floatTarget(r, size, size);
          try {
            drawInto(r, t, () => r.render(scene, cam));
            if (v.label === "defaults") shot = pixels(r, t);
          } finally {
            t.dispose();
          }
        }
        // three threw drawing it (the draw was left out), or its GLSL did not compile
        const threw = probe.pieces.find((p) => p.b.broken);
        if (threw) {
          const at = lineOf(threw.b.broken!);
          broke(v, threw.b.broken!, at?.line, at?.column);
          continue;
        }
        // GLSL that did not compile or link
        const failed = [...progs.values()].flatMap((m) => [...m.values()]).find((p) => p.diagnostics?.runnable === false);
        if (failed) {
          const f = glslFailure(r.getContext(), failed.program, failed.vertexShader, failed.fragmentShader, s.text);
          broke(v, f.message, f.line);
          continue;
        }
        // an extended material's own uniforms, which drawing it (its onBeforeCompile) gave
        const unset = probe.pieces.map((p) => (p.b.material ? uniformProblem(ownUniforms(r, p.b.material), s) : null)).find((u) => u !== null);
        if (unset) {
          broke(v, unset.message, unset.line);
          continue;
        }
        rep.builds.push({ label: v.label, error: null });
        const gl = r.getContext();
        const size = (p: Program) => ({ vertex: gl.getShaderSource(p.vertexShader)?.length ?? 0, fragment: gl.getShaderSource(p.fragmentShader)?.length ?? 0 });
        if (v.label === "defaults") {
          const first = probe.pieces[0];
          const material = first.b.material ?? first.b.pass?.material ?? null;
          const p = material ? progs.get(first.drawnOn)?.get(material) : undefined;
          if (material && p) {
            rep.uniforms = uniformsOf(r, material, p, lib);
            rep.programs.push({ on: s.kind === "screen" ? "the test scene" : "a sphere", ...size(p) });
          }
        }
        if (shot) {
          rep.preview = look(shot);
          if (rep.preview.nan) problem({ level: "warning", message: nanText(rep.preview.nan / (shot.length / 4)) });
          if (s.kind === "material" && rep.preview.drawn === 0) problem({ level: "warning", message: NOTHING });
          if (s.kind === "screen" && rep.preview.uniform) problem({ level: "warning", message: ONE_COLOUR });
        }
        // the parts of a use that are skinned or instanced: does the vertex shader skin and instance them?
        if (!v.site) continue;
        const notSkinned: string[] = [];
        const notInstanced: string[] = [];
        // one program line per kind of part: the largest program among them
        const kinds = new Map<string, { parts: number; vertex: number; fragment: number }>();
        let type = "";
        for (const piece of probe.pieces) {
          const m = piece.b.material;
          const p = m ? progs.get(piece.drawnOn)?.get(m) : undefined;
          if (!piece.part || !m || !p) continue;
          type = m.type;
          const vertex = gl.getShaderSource(p.vertexShader) ?? "";
          if (piece.part.skinned && !skins(vertex)) notSkinned.push(piece.part.name);
          if (piece.part.instanced && !instances(vertex)) notInstanced.push(piece.part.name);
          if (piece.part.skinned || piece.part.instanced) {
            const kind = [piece.part.skinned && "skinned", piece.part.instanced && "instanced"].filter(Boolean).join(", ");
            const k = kinds.get(kind) ?? { parts: 0, vertex: 0, fragment: 0 };
            const n = size(p);
            kinds.set(kind, { parts: k.parts + 1, vertex: Math.max(k.vertex, n.vertex), fragment: Math.max(k.fragment, n.fragment) });
          }
        }
        for (const [kind, k] of kinds) rep.programs.push({ on: `${siteText(v.site)}, ${k.parts} ${kind} part${k.parts === 1 ? "" : "s"}`, vertex: k.vertex, fragment: k.fragment });
        const list = (names: string[]) => {
          const u = [...new Set(names)];
          return u.length > 6 ? `${u.slice(0, 5).join(", ")} and ${u.length - 5} more` : u.join(", ");
        };
        const site = v.site;
        if (notSkinned.length) {
          problem({
            level: "warning",
            message: `${siteText(site)}: ${site.src}'s parts ${list(notSkinned)} are skinned; this ${type} does not skin, so they will not animate: extend ctx.base, or add three's skinning chunks (<skinning_pars_vertex> above main, <skinbase_vertex> and <skinning_vertex> in it)`,
          });
        }
        if (notInstanced.length) {
          problem({
            level: "warning",
            message: `${siteText(site)}: MultiMesh3D draws ${site.src}'s parts ${list(notInstanced)} instanced; this ${type} does not instance, so every instance draws in one place: extend ctx.base, or add three's instancing chunks (<batching_pars_vertex> above main, <batching_vertex> and <project_vertex> in it)`,
          });
        }
      } finally {
        probe.dispose();
      }
    }
  } finally {
    frame?.dispose();
    scratch?.dispose();
  }
}

const NOTHING = "the preview draws nothing: every pixel is the background (an opacity of 0, a discard everywhere, or gl_Position off the screen?)";
const ONE_COLOUR = "the preview is one colour all over: the pass hides the frame (does it read tDiffuse at vUv?)";
const nanText = (share: number) => `the preview has NaN pixels (${(share * 100).toFixed(1)}% of it): look for sqrt, pow or log of a negative number, a division by zero, or normalize of a zero vector`;

/** The shader built for one thing a variant draws, and the object drawn with it. */
interface Piece {
  b: BuiltShader;
  drawnOn: THREE.Object3D;
  /** A part of the asset a scene's node draws with it, as that node draws it. */
  part?: { name: string; skinned: boolean; instanced: boolean };
}

interface Probe {
  root: THREE.Object3D;
  pieces: Piece[];
  dispose(): void;
}

/** Builds a variant on what it is drawn on: a sphere, the node's own mesh, the asset's parts, or instanced parts. */
function probeFor(lib: ShaderLibrary, r: THREE.WebGLRenderer | null, s: LoadedShader, v: Variant): Probe {
  const site = v.site;
  const build = (base: THREE.Material | null) => lib.build(s.path, v.params, base)!;
  const shaded = (b: BuiltShader) => (b.material && !b.broken ? b.material : placeholderMaterial());
  const none = () => undefined;
  if (s.kind === "screen") {
    const root = new THREE.Object3D();
    return { root, pieces: [{ b: build(null), drawnOn: root }], dispose: none };
  }
  if (!site?.loaded) {
    // a sphere, or a MeshInstance3D's own mesh and material
    const bases = site?.base ? [site.base].flat() : [null];
    const bs = bases.map(build);
    const mats = bs.map(shaded);
    const mesh = new THREE.Mesh(site?.mesh ?? MESHES.sphere(), Array.isArray(site?.base) ? mats : mats[0]);
    return { root: mesh, pieces: bs.map((b) => ({ b, drawnOn: mesh })), dispose: none };
  }
  const draws = site.draws!;
  const pieces: Piece[] = [];
  if (!site.instanced) {
    // as an Asset node has it: a copy of the model, the parts this shader draws built on their own materials
    const { root } = site.loaded.instance();
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (![mesh.material].flat().some((m) => draws(mesh, m))) {
        mesh.visible = false;
        return;
      }
      const one = (m: THREE.Material) => {
        if (!draws(mesh, m)) return m;
        const b = build(m);
        pieces.push({ b, drawnOn: mesh, part: { name: mesh.name || m.name, skinned: !!(mesh as THREE.SkinnedMesh).isSkinnedMesh, instanced: false } });
        return shaded(b);
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(one) : one(mesh.material);
    });
    return { root, pieces, dispose: none };
  }
  // as MultiMesh3D draws it: each part an InstancedMesh2, with the part's skeleton when it is skinned
  const root = new THREE.Group();
  const ims: InstancedMesh2[] = [];
  site.loaded.result.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of [mesh.material].flat()) {
      if (!draws(mesh, m)) continue;
      const b = build(m);
      const skinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh ? (mesh as THREE.SkinnedMesh) : null;
      const im = new InstancedMesh2(mesh.geometry, shaded(b), { capacity: 2, renderer: r ?? undefined });
      if (skinned) {
        im.initSkeleton(skinned.skeleton, false);
        im.bindMode = THREE.DetachedBindMode;
      }
      im.perObjectFrustumCulled = false;
      im.addInstances(2, (e, i) => e.position.set(i * 2, 0, 0));
      root.add(im);
      ims.push(im);
      pieces.push({ b, drawnOn: im, part: { name: mesh.name || m.name, skinned: !!skinned, instanced: true } });
    }
  });
  return { root, pieces, dispose: () => ims.forEach((im) => im.dispose()) };
}

// ---- see -----------------------------------------------------------------------------------------------------------------

export interface PreviewOptions {
  path: string;
  /** Game times to draw at, in seconds. */
  at: number[];
  /** sphere, plane, box, knot or an asset file (default: sphere; a screen shader draws over the test scene). */
  mesh?: string;
  params?: Record<string, unknown>;
  /** Image size as a share of game.view. */
  scale: number;
  camera?: CameraSpec;
}

export interface PreviewResult {
  path: string;
  kind: ShaderKind | null;
  name?: string;
  status: ShaderStatus;
  problems: ShaderProblem[];
  /** The params it was drawn with, and those params.json or --params gave. */
  values: Record<string, ShaderParamValue>;
  given: { file: string[]; job: string[] };
  /** What it was drawn on. */
  on: string;
  frames: { t: number; png: string }[];
  width: number;
  height: number;
  drawCalls: number;
  triangles: number;
}

/** Draws a shader at the times asked, under neutral lights (material) or over the test scene (screen), as PNGs. */
export async function previewShader(engine: Engine, o: PreviewOptions): Promise<PreviewResult> {
  const lib = engine.shaders;
  const r = engine.renderer;
  if (!r) throw new Error("WebGL is not available in the headless browser: set DRAUM_GL=swiftshader");
  const s = await lib.ensure(o.path);
  const params = o.params ?? {};
  const [vw, vh] = engine.header.view;
  const aspect = vw / vh;
  const cam = new THREE.PerspectiveCamera(o.camera?.fov ?? 40, aspect, 0.05, 200);
  // what it is drawn on: a mesh with the shader's material, an asset with it on every material, or nothing (screen)
  let object: THREE.Object3D | null = null;
  let on = "";
  let mixer: THREE.AnimationMixer | null = null;
  const mesh = o.mesh;
  if (mesh && !(PREVIEW_MESHES as readonly string[]).includes(mesh)) {
    declareAsset(mesh, {});
    await engine.assets.loadDeclared();
    const a = engine.assets.get(mesh, {});
    const { root, clips } = a.instance();
    object = root;
    on = `${a.src}${a.status === "broken" ? ` (broken: ${a.problems.find((p) => p.level === "error")?.message ?? "see draum skap check"})` : ""}`;
    if (clips.length) {
      mixer = new THREE.AnimationMixer(root);
      mixer.clipAction(clips[0]).play();
      on += `, clip ${clips[0].name}`;
    }
  } else if (s.kind !== "screen") {
    const name = (mesh ?? "sphere") as (typeof PREVIEW_MESHES)[number];
    object = new THREE.Mesh(MESHES[name](), new THREE.MeshStandardMaterial({ color: "#b8bcc4", roughness: 0.7 }));
    on = MESH_NAMES[name];
  }
  // the shader on it: built per base material, the placeholder when it is broken
  const built: BuiltShader[] = [];
  const meshes: { mesh: THREE.Mesh; bases: THREE.Material | THREE.Material[] }[] = [];
  let pass: { built: BuiltShader | null; placeholder: ShaderPass } | null = null;
  if (s.kind === "screen") pass = lib.pass(s.path, params, null);
  else {
    object!.traverse((x) => {
      const m = x as THREE.Mesh;
      if (m.isMesh) meshes.push({ mesh: m, bases: m.material });
    });
  }
  const shade = () => {
    for (const { mesh: m, bases } of meshes) {
      const one = (base: THREE.Material) => {
        if (s.error || s.kind !== "material") return placeholderMaterial();
        const b = lib.build(s.path, params, base);
        if (b && !built.includes(b)) built.push(b);
        return b?.material && !b.broken ? b.material : placeholderMaterial();
      };
      m.material = Array.isArray(bases) ? bases.map(one) : one(bases);
    }
  };
  shade();
  const scene = s.kind === "screen" ? testScene(object) : null;
  let stage: THREE.Scene;
  if (scene) {
    stage = scene.scene;
    if (o.camera) useCamera(scene.camera, o.camera, aspect);
    else {
      scene.camera.aspect = aspect;
      scene.camera.updateProjectionMatrix();
    }
    cam.copy(scene.camera);
  } else {
    stage = new THREE.Scene();
    stage.background = gradient("#3b4048", "#17191d");
    stage.add(neutralLights(), object!);
    if (o.camera) useCamera(cam, o.camera, aspect);
    else frameOn(cam, object!, aspect);
  }
  await texturesLoaded();
  const effects = pass ? new EffectStack(r) : null;
  const passNow = () => (pass!.built?.pass && !pass!.built.broken ? pass!.built.pass : pass!.placeholder);
  const draw = () => {
    if (effects) effects.render(stage, cam, [passNow()]);
    else r.render(stage, cam);
  };
  engine.resize(o.scale);
  const frames: PreviewResult["frames"] = [];
  let drawCalls = 0;
  let triangles = 0;
  for (const t of [...new Set(o.at)].sort((a, b) => a - b)) {
    lib.prepareAt(t, engine.header.tickRate);
    mixer?.setTime(t);
    const before = built.filter((b) => b.broken).length + (pass?.built?.broken ? 1 : 0);
    draw();
    // GLSL that failed in this frame (or an update() that threw) draws as the placeholder: draw it again
    if (built.filter((b) => b.broken).length + (pass?.built?.broken ? 1 : 0) !== before) {
      shade();
      draw();
    }
    drawCalls = r.info.render.calls;
    triangles = r.info.render.triangles;
    frames.push({ t, png: r.domElement.toDataURL("image/png") });
  }
  engine.resize(1);
  const problems = [...s.problems, ...s.runtime];
  // the first frame again in a float target: NaN pixels, or nothing drawn
  if (!s.error) {
    const w = 160;
    const h = Math.max(1, Math.round(160 / aspect));
    const t = floatTarget(r, w, h);
    try {
      lib.prepareAt(frames[0]?.t ?? 0, engine.header.tickRate);
      mixer?.setTime(frames[0]?.t ?? 0);
      let seen: { drawn: number; nan: number; uniform: boolean };
      if (pass) {
        const f = floatTarget(r, w, h);
        drawInto(r, f, () => r.render(stage, cam));
        runPass(r, passNow(), f, t);
        f.dispose();
        seen = look(pixels(r, t));
      } else {
        const bg = stage.background;
        stage.background = null;
        drawInto(r, t, () => r.render(stage, cam));
        stage.background = bg;
        seen = look(pixels(r, t));
      }
      if (seen.nan) problems.push({ level: "warning", message: nanText(seen.nan / (w * h)) });
      if (!pass && seen.drawn === 0) problems.push({ level: "warning", message: NOTHING });
      if (pass && seen.uniform) problems.push({ level: "warning", message: ONE_COLOUR });
    } finally {
      t.dispose();
    }
  }
  const { values } = resolveShaderParams(s.specs, s.fileParams, params);
  return {
    path: s.path,
    kind: s.kind,
    name: s.header?.name,
    status: shaderStatus(problems),
    problems,
    values,
    given: { file: Object.keys(s.fileParams).filter((k) => k in s.specs), job: Object.keys(params).filter((k) => k in s.specs) },
    on: on || "the test scene",
    frames,
    width: Math.round(vw * o.scale),
    height: Math.round(vh * o.scale),
    drawCalls,
    triangles,
  };
}
