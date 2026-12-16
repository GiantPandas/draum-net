import * as THREE from "three";
import { asEngine } from "./harness/context.js";
import type { GameSource } from "./source.js";
import { getTree, normalise } from "./tree.js";

/**
 * Meshes and materials written as plain data, so scenes stay editable as files: `{ shape: 'box', size: [2, 1, 2] }`
 * and `{ color: '#c0a060', roughness: 0.4 }`. Each literal is checked (unknown keys, wrong types and out-of-range
 * values throw with what is allowed) and built once per start of the game: equal literals share one geometry or
 * material within a run, and every start builds them afresh, so a change a script made to one does not carry over.
 */

export type MeshShape = "box" | "sphere" | "plane" | "cylinder" | "capsule" | "cone" | "torus";

/** A mesh as data. Sizes in metres; the names match CollisionShape3D's. */
export interface MeshLiteral {
  shape: MeshShape;
  /** box: [x, y, z] (default [1, 1, 1]); plane: [width, depth] (default [2, 2]). */
  size?: number[];
  /** sphere 0.5, cylinder 0.5, capsule 0.5, cone 0.5; torus: from the centre to the middle of the ring, 0.75. */
  radius?: number;
  /** cylinder 2, capsule 2 (its whole length, caps included), cone 1. */
  height?: number;
  /** torus: the ring's thickness as a radius, 0.25. */
  tube?: number;
  /** Detail: faces around for round shapes (32; torus 48), cuts per side for box and plane (1). */
  segments?: number;
}

/** A MeshStandardMaterial as data. */
export interface MaterialLiteral {
  color?: string | number;
  roughness?: number;
  metalness?: number;
  emissive?: string | number;
  emissiveIntensity?: number;
  opacity?: number;
  transparent?: boolean;
  flatShading?: boolean;
  /** A game-relative image file: 'textures/bricks.png'. */
  map?: string;
  /** How many times the map fits across and along the surface: [u, v] ([20, 20] tiles grass on a big floor). Needs a map. */
  repeat?: [number, number];
  /** How far the map moves across and along, in map widths: [u, v]. Needs a map. */
  offset?: [number, number];
}

export const MESH_SHAPES: MeshShape[] = ["box", "sphere", "plane", "cylinder", "capsule", "cone", "torus"];

/** The keys each shape takes, besides `shape`. */
const SHAPE_KEYS: Record<MeshShape, string[]> = {
  box: ["size", "segments"],
  sphere: ["radius", "segments"],
  plane: ["size", "segments"],
  cylinder: ["radius", "height", "segments"],
  capsule: ["radius", "height", "segments"],
  cone: ["radius", "height", "segments"],
  torus: ["radius", "tube", "segments"],
};

export const MATERIAL_KEYS = ["color", "roughness", "metalness", "emissive", "emissiveIntensity", "opacity", "transparent", "flatShading", "map", "repeat", "offset"] as const;

/** The colour MeshInstance3D draws with when it has no material. */
export const DEFAULT_COLOR = "#b8bcc4";
export const DEFAULT_ROUGHNESS = 0.7;

/** A plain object written as data (not a three.js object or a class instance). */
export function isLiteral(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

const shown = (v: unknown) => (typeof v === "string" ? JSON.stringify(v) : Array.isArray(v) ? JSON.stringify(v) : String(v));

// ---- meshes --------------------------------------------------------------------------------------------------------

const geometries = new Map<string, THREE.BufferGeometry>();

/**
 * Forgets the geometries and materials built so far, and the tiled textures (repeat, offset): the engine calls it on
 * every start, so each run builds its own and changes a script made to a shared one stay in that run. The loaded
 * images are kept, and a tiled texture made again shares its image.
 */
export function resetLiterals() {
  geometries.clear();
  materials.clear();
  for (const e of textures.values()) e.placed.clear();
}

/** The geometry for a mesh literal (shared by equal literals). `what` names the prop in errors. */
export function meshFromLiteral(lit: Record<string, unknown>, what: string): THREE.BufferGeometry {
  const shape = lit.shape;
  if (shape === undefined) throw new Error(`${what} needs a shape: { shape: '${MESH_SHAPES.join("' | '")}', … }`);
  if (typeof shape !== "string" || !(MESH_SHAPES as string[]).includes(shape)) throw new Error(`${what}: unknown shape ${shown(shape)} (${MESH_SHAPES.join(", ")})`);
  const kind = shape as MeshShape;
  const keys = SHAPE_KEYS[kind];
  for (const k of Object.keys(lit)) {
    if (k !== "shape" && !keys.includes(k)) throw new Error(`${what}: a ${kind} has no "${k}" (it takes ${keys.join(", ")})`);
  }
  const num = (k: string, def: number) => {
    const v = lit[k];
    if (v === undefined) return def;
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw new Error(`${what}.${k} must be a number above 0 (metres), got ${shown(v)}`);
    return v;
  };
  const round = kind !== "box" && kind !== "plane";
  const segDefault = kind === "torus" ? 48 : round ? 32 : 1;
  const seg = lit.segments === undefined ? segDefault : (lit.segments as number);
  const segMin = round ? 3 : 1;
  if (!Number.isInteger(seg) || seg < segMin || seg > 512) throw new Error(`${what}.segments must be a whole number from ${segMin} to 512, got ${shown(lit.segments)}`);

  let size: number[] = [];
  if (kind === "box" || kind === "plane") {
    const n = kind === "box" ? 3 : 2;
    const v = lit.size ?? (kind === "box" ? [1, 1, 1] : [2, 2]);
    if (!Array.isArray(v) || v.length !== n || !v.every((x) => typeof x === "number" && Number.isFinite(x) && x > 0)) {
      throw new Error(`${what}.size must be ${kind === "box" ? "[x, y, z]" : "[width, depth]"} in metres, each above 0, got ${shown(v)}`);
    }
    size = v as number[];
  }
  const radius = num("radius", kind === "torus" ? 0.75 : 0.5);
  const height = num("height", kind === "cone" ? 1 : 2);
  const tube = num("tube", 0.25);
  if (kind === "capsule" && height < 2 * radius) {
    throw new Error(`${what}: a capsule's height is its whole length, caps included: ${height} is less than twice the radius ${radius}`);
  }
  if (kind === "torus" && tube > radius) throw new Error(`${what}: the torus's tube ${tube} is thicker than its radius ${radius}`);

  const key = JSON.stringify([kind, size, radius, height, tube, seg]);
  let g = geometries.get(key);
  if (g) return g;
  switch (kind) {
    case "box":
      g = new THREE.BoxGeometry(size[0], size[1], size[2], seg, seg, seg);
      break;
    case "plane":
      // lies on the ground (XZ) facing up, like Godot's PlaneMesh
      g = new THREE.PlaneGeometry(size[0], size[1], seg, seg).rotateX(-Math.PI / 2);
      break;
    case "sphere":
      g = new THREE.SphereGeometry(radius, seg, Math.max(2, Math.round(seg / 2)));
      break;
    case "cylinder":
      g = new THREE.CylinderGeometry(radius, radius, height, seg);
      break;
    case "cone":
      g = new THREE.ConeGeometry(radius, height, seg);
      break;
    case "capsule":
      g = new THREE.CapsuleGeometry(radius, height - 2 * radius, Math.max(2, Math.round(seg / 4)), seg);
      break;
    case "torus":
      // lies flat (around Y), like Godot's TorusMesh
      g = new THREE.TorusGeometry(radius, tube, Math.max(3, Math.round(seg / 3)), seg).rotateX(Math.PI / 2);
      break;
  }
  g.name = kind;
  geometries.set(key, g);
  return g;
}

// ---- materials -----------------------------------------------------------------------------------------------------

const materials = new Map<string, THREE.MeshStandardMaterial>();
const _c = new THREE.Color();
/** The image files a map may name. */
const IMAGE = /\.(png|jpe?g|webp|gif|avif)$/i;

/** '#rrggbb' for a colour a scene may write ('#abc', '#aabbcc', a CSS name, 'rgb(…)', 'hsl(…)', 0xaabbcc), or null. */
function colorHex(v: unknown): string | null {
  if (typeof v === "number") return Number.isInteger(v) && v >= 0 && v <= 0xffffff ? `#${v.toString(16).padStart(6, "0")}` : null;
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(s) && !(s in THREE.Color.NAMES) && !/^(rgb|hsl)a?\([^)]*\)$/.test(s)) return null;
  // three leaves the colour as it was when it cannot read the text: start from a value no colour has
  _c.r = -1;
  _c.setStyle(s);
  return _c.r === -1 ? null : `#${_c.getHexString()}`;
}

/** The material for a material literal (shared by equal literals). `what` names the prop in errors. */
export function materialFromLiteral(lit: Record<string, unknown>, what: string): THREE.MeshStandardMaterial {
  for (const k of Object.keys(lit)) {
    if (!(MATERIAL_KEYS as readonly string[]).includes(k)) throw new Error(`${what} has no "${k}" (it takes ${MATERIAL_KEYS.join(", ")})`);
  }
  const color = (k: string, def: string) => {
    if (lit[k] === undefined) return def;
    const hex = colorHex(lit[k]);
    if (!hex) throw new Error(`${what}.${k} must be a colour like '#c0a060' or 'tomato', got ${shown(lit[k])}`);
    return hex;
  };
  const unit = (k: string, def: number, max = 1) => {
    const v = lit[k];
    if (v === undefined) return def;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max) throw new Error(`${what}.${k} must be a number from 0 to ${max}, got ${shown(v)}`);
    return v;
  };
  const flag = (k: string, def: boolean) => {
    const v = lit[k];
    if (v === undefined) return def;
    if (typeof v !== "boolean") throw new Error(`${what}.${k} must be true or false, got ${shown(v)}`);
    return v;
  };
  let map: string | null = null;
  if (lit.map !== undefined && lit.map !== null) {
    const v = lit.map;
    if (typeof v !== "string" || !IMAGE.test(v) || v.startsWith("/") || v.includes("://") || v.split("/").includes("..")) {
      throw new Error(`${what}.map must be an image file in the game folder, like 'textures/bricks.png', got ${shown(v)}`);
    }
    map = normalise(v);
  }
  // repeat and offset place the map's image: a texture of its own with them, which shares the image
  const pair = (k: "repeat" | "offset", meaning: string): [number, number] | null => {
    const v = lit[k];
    if (v === undefined) return null;
    if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === "number" && Number.isFinite(x))) {
      throw new Error(`${what}.${k} must be [u, v], two numbers (${meaning}), got ${shown(v)}`);
    }
    if (!map) throw new Error(`${what}.${k} places the map's image, and there is no map: add one, like map: 'textures/grass.png'`);
    return [v[0], v[1]];
  };
  const repeat = pair("repeat", "how many times the map fits across and along");
  const offset = pair("offset", "how far the map moves across and along, in map widths");
  const opacity = unit("opacity", 1);
  const spec = {
    // a map shows its own colours: the tint defaults to white then
    color: color("color", map ? "#ffffff" : DEFAULT_COLOR),
    roughness: unit("roughness", DEFAULT_ROUGHNESS),
    metalness: unit("metalness", 0),
    emissive: color("emissive", "#000000"),
    emissiveIntensity: unit("emissiveIntensity", 1, 100),
    opacity,
    transparent: flag("transparent", opacity < 1),
    flatShading: flag("flatShading", false),
    map,
    repeat,
    offset,
  };
  const key = JSON.stringify(spec);
  let m = materials.get(key);
  if (m) return m;
  m = new THREE.MeshStandardMaterial({
    color: spec.color,
    roughness: spec.roughness,
    metalness: spec.metalness,
    emissive: spec.emissive,
    emissiveIntensity: spec.emissiveIntensity,
    opacity: spec.opacity,
    transparent: spec.transparent,
    flatShading: spec.flatShading,
    map: map ? (repeat || offset ? placedTexture(map, repeat ?? [1, 1], offset ?? [0, 0], `${what}.map`) : textureAt(map, `${what}.map`)) : null,
  });
  materials.set(key, m);
  return m;
}

// ---- textures ------------------------------------------------------------------------------------------------------

interface TextureEntry {
  texture: THREE.Texture;
  started: boolean;
  done: Promise<string | null> | null;
  /** The textures with a repeat or an offset, by "repeat|offset": each shares the image. */
  placed: Map<string, THREE.Texture>;
}

const textures = new Map<string, TextureEntry>();
let textureSource: GameSource | null = null;

/**
 * A game image as a texture (sRGB), shared by path. It fills in when the image has loaded. Once the game is booting,
 * a path that names no file of the game throws (`what` names the prop in that error).
 */
export function textureAt(path: string, what = "texture"): THREE.Texture {
  const p = normalise(path);
  let e = textures.get(p);
  if (!e) {
    if (textureSource && !textureSource.files.includes(p)) {
      const images = textureSource.files.filter((f) => IMAGE.test(f));
      const list = images.length ? `images in the game: ${images.slice(0, 10).join(", ")}${images.length > 10 ? ", …" : ""}` : "the game has no images";
      throw new Error(`${what}: there is no file ${p} in the game folder (${list})`);
    }
    const texture = new THREE.Texture();
    texture.name = p;
    texture.colorSpace = THREE.SRGBColorSpace;
    e = { texture, started: false, done: null, placed: new Map() };
    textures.set(p, e);
  }
  if (textureSource && !e.started) startLoad(p, e, textureSource);
  return e.texture;
}

/**
 * The image at `path` tiled `repeat` times across and along and moved by `offset` (in map widths): a texture of its
 * own that wraps (RepeatWrapping) and shares the image, so the map's other users keep theirs. Shared by path,
 * repeat and offset.
 */
function placedTexture(path: string, repeat: [number, number], offset: [number, number], what: string): THREE.Texture {
  const base = textureAt(path, what);
  const e = textures.get(normalise(path))!;
  const key = `${repeat}|${offset}`;
  let t = e.placed.get(key);
  if (!t) {
    t = new THREE.Texture();
    t.source = base.source;
    t.name = base.name;
    t.colorSpace = base.colorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.fromArray(repeat);
    t.offset.fromArray(offset);
    // an image that has loaded already goes to the GPU for this texture too; else it does when it loads
    if (base.image) t.needsUpdate = true;
    e.placed.set(key, t);
  }
  return t;
}

function startLoad(path: string, e: TextureEntry, source: GameSource) {
  e.started = true;
  if (!source.files.includes(path)) {
    e.done = Promise.resolve(`material map ${path}: there is no such file in the game folder`);
  } else {
    // engine scope: a map asked for while the game runs is not one of its tracked loads
    e.done = asEngine(() => new THREE.ImageLoader().loadAsync(source.url(path))).then(
      (img) => {
        e.texture.image = img;
        e.texture.needsUpdate = true;
        for (const t of e.placed.values()) t.needsUpdate = true;
        return null;
      },
      () => `material map ${path} did not load (is it an image?)`,
    );
  }
  // a texture first asked for while the game runs is an error of that run (boot reports the others as load errors)
  const tree = getTree();
  if (tree) e.done.then((problem) => problem && tree._error(new Error(problem), null, "loading a texture"));
}

/**
 * Where textures load from. The engine sets it when it boots, before the scenes load, so a map that names no file
 * throws where the scene or script wrote it; textures asked for before then start loading now.
 */
export function setTextureSource(source: GameSource) {
  textureSource = source;
  for (const [p, e] of textures) if (!e.started) startLoad(p, e, source);
}

/**
 * Waits until every texture asked for so far has loaded or failed, those asked for meanwhile included, and returns
 * what went wrong. Boot reports these as load errors; a headless frame waits on it so it never draws a texture that
 * is still loading (ticks are synchronous there, so an image would otherwise never arrive between them).
 */
export async function texturesLoaded(): Promise<string[]> {
  for (;;) {
    const entries = [...textures.values()];
    const problems = await Promise.all(entries.map((e) => e.done));
    if (textures.size === entries.length) return problems.filter((p): p is string => !!p);
  }
}
