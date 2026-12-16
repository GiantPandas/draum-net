import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * skap/kit: helpers for asset files that plain three.js leaves to you. Rigging: a skeleton from bone positions,
 * a mesh skinned to it with automatic weights, or parts bound rigidly to bones. Textures: a canvas texture drawn by a
 * function, in the right colour space.
 */

export type Vec3 = [number, number, number];

export interface BoneSpec {
  name: string;
  /** The bone's head (its pivot), in the asset's space, metres. */
  at: Vec3;
  /** Where a bone without children ends, for its weights; by default it carries on half its parent's length. */
  tail?: Vec3;
  children?: BoneSpec[];
}

export interface Rig {
  root: THREE.Bone;
  bones: THREE.Bone[];
  skeleton: THREE.Skeleton;
  /** A bone by name; throws on a name the rig does not have. */
  get(name: string): THREE.Bone;
}

/** Builds bones from a tree of names and positions (in the asset's space). Bones start unrotated. */
export function skeleton(spec: BoneSpec): Rig {
  const bones: THREE.Bone[] = [];
  const make = (s: BoneSpec, parentAt: THREE.Vector3 | null): THREE.Bone => {
    if (bones.some((b) => b.name === s.name)) throw new Error(`skeleton: two bones are named "${s.name}"`);
    const b = new THREE.Bone();
    b.name = s.name;
    const at = new THREE.Vector3(...s.at);
    b.position.copy(parentAt ? at.clone().sub(parentAt) : at);
    b.userData.head = s.at;
    if (s.tail) b.userData.tail = s.tail;
    bones.push(b);
    for (const c of s.children ?? []) b.add(make(c, at));
    return b;
  };
  const root = make(spec, null);
  const skeleton = new THREE.Skeleton(bones);
  return {
    root,
    bones,
    skeleton,
    get(name) {
      const b = bones.find((x) => x.name === name);
      if (!b) throw new Error(`no bone "${name}"; bones: ${bones.map((x) => x.name).join(", ")}`);
      return b;
    },
  };
}

/** Each bone as the segment(s) its weights are measured from: head to each child's head, or head to its tail. */
function segments(rig: Rig, only?: string[]): { bone: number; a: THREE.Vector3; b: THREE.Vector3 }[] {
  const out: { bone: number; a: THREE.Vector3; b: THREE.Vector3 }[] = [];
  rig.bones.forEach((bone, i) => {
    if (only && !only.includes(bone.name)) return;
    const head = new THREE.Vector3(...(bone.userData.head as Vec3));
    const kids = bone.children.filter((c): c is THREE.Bone => (c as THREE.Bone).isBone);
    if (kids.length) {
      for (const k of kids) out.push({ bone: i, a: head, b: new THREE.Vector3(...(k.userData.head as Vec3)) });
    } else if (bone.userData.tail) {
      out.push({ bone: i, a: head, b: new THREE.Vector3(...(bone.userData.tail as Vec3)) });
    } else if (bone.parent && (bone.parent as THREE.Bone).isBone) {
      const ph = new THREE.Vector3(...((bone.parent as THREE.Bone).userData.head as Vec3));
      out.push({ bone: i, a: head, b: head.clone().add(head.clone().sub(ph).multiplyScalar(0.5)) });
    } else {
      out.push({ bone: i, a: head, b: head.clone() });
    }
  });
  if (only) for (const name of only) rig.get(name);
  return out;
}

function bind(geometry: THREE.BufferGeometry, rig: Rig, material?: THREE.Material | THREE.Material[]): THREE.SkinnedMesh {
  const mesh = new THREE.SkinnedMesh(geometry, material ?? new THREE.MeshStandardMaterial({ color: 0xb8bcc4, roughness: 0.6 }));
  // The first mesh bound carries the bones; more meshes on the same rig share them.
  if (!rig.root.parent) mesh.add(rig.root);
  mesh.updateMatrixWorld(true);
  rig.root.updateMatrixWorld(true);
  mesh.bind(rig.skeleton);
  return mesh;
}

export interface SkinOptions {
  material?: THREE.Material | THREE.Material[];
  /** Only these bones take part (e.g. the spine bones for a torso, so the arms beside it do not pull it). */
  only?: string[];
  /** How sharply weight falls off with distance from a bone; higher is stiffer. Default 6. */
  falloff?: number;
  /** Bones per vertex, 1 to 4. Default 4. */
  influences?: number;
}

/**
 * A skinned mesh with smooth automatic weights: each vertex follows the bones nearest to it, by distance to the bone
 * segments. Build the geometry in the same space as the bone positions, in its rest pose.
 */
export function skin(geometry: THREE.BufferGeometry, rig: Rig, opts: SkinOptions = {}): THREE.SkinnedMesh {
  const falloff = opts.falloff ?? 6;
  const k = Math.max(1, Math.min(4, Math.round(opts.influences ?? 4)));
  const segs = segments(rig, opts.only);
  const pos = geometry.getAttribute("position");
  const index = new Uint16Array(pos.count * 4);
  const weight = new Float32Array(pos.count * 4);
  const p = new THREE.Vector3();
  const line = new THREE.Line3();
  const closest = new THREE.Vector3();
  const best = new Map<number, number>();
  for (let v = 0; v < pos.count; v++) {
    p.fromBufferAttribute(pos, v);
    best.clear();
    for (const s of segs) {
      line.set(s.a, s.b);
      line.closestPointToPoint(p, true, closest);
      const w = 1 / Math.max(closest.distanceTo(p), 1e-4) ** falloff;
      best.set(s.bone, Math.max(best.get(s.bone) ?? 0, w));
    }
    const top = [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, k);
    const sum = top.reduce((n, [, w]) => n + w, 0);
    top.forEach(([bone, w], j) => {
      index[v * 4 + j] = bone;
      weight[v * 4 + j] = w / sum;
    });
  }
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(index, 4));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weight, 4));
  return bind(geometry, rig, opts.material);
}

export interface Part {
  geometry: THREE.BufferGeometry;
  /** The bone this part moves with, whole. */
  bone: string;
  /** A vertex colour for the part; parts without one are white. */
  color?: THREE.ColorRepresentation;
}

/**
 * One skinned mesh from parts that each move rigidly with one bone: the blocky, low-poly character. With colours, the
 * material uses vertex colours.
 */
export function skinParts(parts: Part[], rig: Rig, material?: THREE.Material): THREE.SkinnedMesh {
  if (!parts.length) throw new Error("skinParts: no parts");
  const indexed = parts.every((x) => x.geometry.index);
  const shared = ["position", "normal", "uv"].filter((a) => parts.every((x) => x.geometry.getAttribute(a)));
  const colored = parts.some((x) => x.color !== undefined);
  const color = new THREE.Color();
  const geoms = parts.map((x) => {
    const src = indexed ? x.geometry : x.geometry.index ? x.geometry.toNonIndexed() : x.geometry;
    const g = new THREE.BufferGeometry();
    for (const a of shared) g.setAttribute(a, src.getAttribute(a));
    if (src.index) g.setIndex(src.index);
    const n = src.getAttribute("position").count;
    const bone = rig.bones.indexOf(rig.get(x.bone));
    const si = new Uint16Array(n * 4);
    const sw = new Float32Array(n * 4);
    for (let v = 0; v < n; v++) {
      si[v * 4] = bone;
      sw[v * 4] = 1;
    }
    g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(sw, 4));
    if (colored) {
      color.set(x.color ?? 0xffffff);
      const c = new Float32Array(n * 3);
      for (let v = 0; v < n; v++) color.toArray(c, v * 3);
      g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
    }
    return g;
  });
  const merged = mergeGeometries(geoms);
  if (!merged) throw new Error("skinParts: the parts' geometries could not be merged");
  const mat = material ?? new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, vertexColors: colored });
  return bind(merged, rig, mat);
}

/**
 * A texture drawn by a function on a square canvas, `size` pixels a side (keep it a power of two), in the sRGB colour
 * space as colour maps need. For data maps (roughness, normal), set `texture.colorSpace = THREE.NoColorSpace`.
 */
export function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, size: number) => void): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  draw(canvas.getContext("2d")!, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}
