import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { OBJExporter } from "three/addons/exporters/OBJExporter.js";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { bakeClips } from "../runtime/index.js";
import { solidity, triangles } from "./inspect.js";
import { simplify } from "./lod.js";
import type { Model } from "./model.js";

export type Format = "glb" | "stl" | "obj";

export interface Exported {
  bytes: Uint8Array;
  triangles: number;
  meshes: number;
  /** For STL: per-mesh watertightness and the closed volume in mm³. */
  solid?: { closed: number; meshes: number; volume: number; problems: string[] };
  clips?: string[];
  skins?: number;
  textures?: number;
  /** For GLB with LODs: the triangle count of each level, LOD0 first. */
  lods?: number[];
}

export interface ExportOptions {
  /** Export only these parts (each with its subtree), by name. */
  parts?: string[];
  /** LOD triangle ratios; the asset's own `lods` by default. */
  lods?: number[];
}

/** The parts to export: the whole model, or the objects with these names (each with its subtree). */
function pick(root: THREE.Object3D, parts?: string[]): THREE.Object3D[] {
  if (!parts?.length) return [root];
  const found: THREE.Object3D[] = [];
  const missing: string[] = [];
  for (const name of parts) {
    const o = root.getObjectByName(name);
    if (o) found.push(o);
    else missing.push(name);
  }
  if (missing.length) {
    const names: string[] = [];
    root.traverse((o) => o.name && names.push(o.name));
    throw new Error(`no part named ${missing.map((m) => `"${m}"`).join(", ")}; parts are: ${names.slice(0, 40).join(", ") || "(none named)"}`);
  }
  return found;
}

/**
 * Copies of the picked objects at their world transforms, without hidden objects, sharing geometry and materials.
 * Skinned meshes are cloned with their skeletons rebound to the copied bones. `copyOf` maps each live object to its copy.
 */
function snapshot(objects: THREE.Object3D[]): { group: THREE.Group; copyOf: Map<THREE.Object3D, THREE.Object3D> } {
  const group = new THREE.Group();
  const copyOf = new Map<THREE.Object3D, THREE.Object3D>();
  for (const o of objects) {
    o.updateMatrixWorld(true);
    let skinned = false;
    o.traverse((x) => (skinned ||= !!(x as THREE.SkinnedMesh).isSkinnedMesh));
    const copy = skinned ? cloneSkinned(o) : o.clone(true);
    const live: THREE.Object3D[] = [];
    const copies: THREE.Object3D[] = [];
    o.traverse((x) => live.push(x));
    copy.traverse((x) => copies.push(x));
    live.forEach((x, i) => copyOf.set(x, copies[i]));
    copy.traverse((x) => {
      const sm = x as THREE.SkinnedMesh;
      if (sm.isSkinnedMesh && sm.skeleton.bones.some((b) => !b)) throw new Error(`"${sm.name || "a skinned mesh"}" uses bones outside the parts exported; export the part that holds its skeleton too`);
    });
    o.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale);
    group.add(copy);
  }
  const drop: THREE.Object3D[] = [];
  group.traverse((x) => {
    if (x !== group && !x.visible) drop.push(x);
  });
  for (const x of drop) x.removeFromParent();
  for (const [live, copy] of [...copyOf]) {
    let gone = false;
    for (let p: THREE.Object3D | null = copy; p && !gone; p = p.parent) gone = drop.includes(p);
    if (gone) copyOf.delete(live);
  }
  return { group, copyOf };
}

function count(root: THREE.Object3D): { tris: number; meshes: number } {
  let tris = 0;
  let meshes = 0;
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      meshes++;
      tris += triangles(o);
    }
  });
  return { tris, meshes };
}

/**
 * Each mesh becomes a group named like it holding `<name>_LOD0` (the mesh) and `<name>_LOD1`… (simplified copies on
 * the same vertices; skinned ones on the same skeleton): the naming Unity turns into an LOD group. The group takes the
 * mesh's transform, so a clip that moves the mesh moves every level. Returns the triangles per level.
 */
async function addLods(group: THREE.Object3D, copyOf: Map<THREE.Object3D, THREE.Object3D>, ratios: number[]): Promise<number[]> {
  const meshes: THREE.Mesh[] = [];
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !(o as THREE.InstancedMesh).isInstancedMesh && triangles(o) > 0) meshes.push(m);
  });
  const levels = [0, ...ratios.map(() => 0)];
  const liveOf = new Map([...copyOf].map(([live, copy]) => [copy, live]));
  for (const mesh of meshes) {
    const name = mesh.name || "mesh";
    const holder = new THREE.Group();
    holder.name = name;
    holder.position.copy(mesh.position);
    holder.quaternion.copy(mesh.quaternion);
    holder.scale.copy(mesh.scale);
    mesh.parent!.add(holder);
    mesh.removeFromParent();
    mesh.position.set(0, 0, 0);
    mesh.quaternion.identity();
    mesh.scale.set(1, 1, 1);
    mesh.name = `${name}_LOD0`;
    holder.add(mesh);
    levels[0] += triangles(mesh);
    for (const [i, ratio] of ratios.entries()) {
      const s = await simplify(mesh.geometry, ratio);
      const sm = mesh as THREE.SkinnedMesh;
      let lod: THREE.Mesh;
      if (sm.isSkinnedMesh) {
        const skinned = new THREE.SkinnedMesh(s.geometry, sm.material);
        skinned.bind(sm.skeleton, sm.bindMatrix);
        lod = skinned;
      } else {
        lod = new THREE.Mesh(s.geometry, mesh.material);
      }
      lod.name = `${name}_LOD${i + 1}`;
      holder.add(lod);
      levels[i + 1] += s.triangles;
    }
    // A clip that moved the mesh now moves its holder.
    const live = liveOf.get(mesh);
    if (live) copyOf.set(live, holder);
  }
  return levels;
}

export async function exportModel(model: Model, format: Format, opts: ExportOptions = {}): Promise<Exported> {
  model.pose(null);
  const picked = pick(model.root, opts.parts);
  if (format === "glb") {
    const { group, copyOf } = snapshot(picked);
    const ratios = opts.lods ?? model.header.lods;
    const lods = ratios.length ? await addLods(group, copyOf, ratios) : undefined;
    const animations = bakeClips(model, { target: (o) => copyOf.get(o), world: new Set(picked) });
    group.name = model.entry.replace(/\.asset\.[^.]+$|\.[^.]+$/, "").split("/").pop() || "asset";
    // Static facts for an engine, in glTF extras of the scene root.
    group.userData = { skap: { format: model.header.format, type: model.header.type, name: model.header.name, tags: model.header.tags, params: model.values } };
    const buf = (await new GLTFExporter().parseAsync(group, { binary: true, animations })) as ArrayBuffer;
    const { tris, meshes } = count(group);
    let skins = 0;
    const textures = new Set<THREE.Texture>();
    group.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) skins++;
      const mats = (o as THREE.Mesh).material;
      for (const m of !mats ? [] : Array.isArray(mats) ? mats : [mats]) for (const v of Object.values(m)) if ((v as THREE.Texture)?.isTexture) textures.add(v as THREE.Texture);
    });
    return { bytes: new Uint8Array(buf), triangles: lods ? lods[0] : tris, meshes, clips: animations.map((a) => a.name), skins, textures: textures.size, lods };
  }
  const { group } = snapshot(picked);
  if (format === "obj") {
    const text = new OBJExporter().parse(group);
    const { tris, meshes } = count(group);
    return { bytes: new TextEncoder().encode(text), triangles: tris, meshes };
  }
  // STL: millimetres and Z up, as slicers expect (three.js is metres, Y up): ×1000 and a quarter turn about X.
  const zUp = new THREE.Group();
  zUp.rotation.x = Math.PI / 2;
  zUp.scale.setScalar(1000);
  zUp.add(group);
  zUp.updateMatrixWorld(true);
  const view = new STLExporter().parse(zUp, { binary: true }) as unknown as DataView;
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  const meshList: THREE.Mesh[] = [];
  zUp.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && triangles(o) > 0) meshList.push(o as THREE.Mesh);
  });
  let closed = 0;
  let volume = 0;
  const problems: string[] = [];
  for (const m of meshList) {
    const s = await solidity(m);
    if (s.closed) {
      closed++;
      volume += Math.abs(s.volume);
      if (s.volume < 0) problems.push(`"${m.name || "(unnamed)"}" is inside out`);
    } else {
      problems.push(`"${m.name || "(unnamed)"}" is not watertight${s.openEdges ? ` (${s.openEdges} open edges)` : ""}`);
    }
  }
  const { tris } = count(zUp);
  return { bytes: new Uint8Array(bytes), triangles: tris, meshes: meshList.length, solid: { closed, meshes: meshList.length, volume, problems } };
}

/** Base64 of bytes, in chunks so large exports do not overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
