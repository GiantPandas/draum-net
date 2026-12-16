import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { MeshoptSimplifier } from "meshoptimizer/simplifier";

/**
 * LODs with meshoptimizer: the same vertices (so UVs, colours and skin weights carry over untouched) with fewer
 * triangles. Attribute seams stay put; each material group is simplified on its own with its borders locked, so groups
 * still meet.
 */

/** How far a LOD may move the surface, as a fraction of the mesh's size, at most. */
const MAX_ERROR = 0.1;

export interface Simplified {
  geometry: THREE.BufferGeometry;
  triangles: number;
}

function floats(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Float32Array {
  const out = new Float32Array(attr.count * attr.itemSize);
  for (let i = 0; i < attr.count; i++) for (let k = 0; k < attr.itemSize; k++) out[i * attr.itemSize + k] = attr.getComponent(i, k);
  return out;
}

const cache = new WeakMap<THREE.BufferGeometry, Map<number, Simplified>>();

/** The geometry with about `ratio` of its triangles. Cached per geometry and ratio. */
export async function simplify(source: THREE.BufferGeometry, ratio: number): Promise<Simplified> {
  let byRatio = cache.get(source);
  if (!byRatio) cache.set(source, (byRatio = new Map()));
  const hit = byRatio.get(ratio);
  if (hit) return hit;
  await MeshoptSimplifier.ready;

  // Indexed, with vertices that are equal in every attribute merged, so the simplifier sees the surface as connected.
  const g = source.index ? source : mergeVertices(source);
  if (!g.index) throw new Error("could not index the geometry for a LOD");
  const positions = floats(g.getAttribute("position"));
  const normal = g.getAttribute("normal");
  const normals = normal ? floats(normal) : null;
  const all = new Uint32Array(g.index.array as ArrayLike<number>);
  const groups = g.groups.length ? g.groups : [{ start: 0, count: all.length, materialIndex: 0 }];
  const parts: { indices: Uint32Array; materialIndex?: number }[] = [];
  for (const grp of groups) {
    const indices = all.subarray(grp.start, grp.start + grp.count);
    const target = Math.max(3, Math.floor((indices.length * ratio) / 3) * 3);
    const flags: ("LockBorder")[] = groups.length > 1 ? ["LockBorder"] : [];
    const [out] = normals
      ? MeshoptSimplifier.simplifyWithAttributes(indices, positions, 3, normals, 3, [0.5, 0.5, 0.5], null, target, MAX_ERROR, flags)
      : MeshoptSimplifier.simplify(indices, positions, 3, target, MAX_ERROR, flags);
    parts.push({ indices: out, materialIndex: grp.materialIndex });
  }
  const geometry = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(g.attributes)) geometry.setAttribute(name, attr);
  const total = parts.reduce((n, p) => n + p.indices.length, 0);
  const index = new Uint32Array(total);
  let at = 0;
  for (const p of parts) {
    index.set(p.indices, at);
    if (g.groups.length) geometry.addGroup(at, p.indices.length, p.materialIndex);
    at += p.indices.length;
  }
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.boundingBox = g.boundingBox;
  geometry.boundingSphere = g.boundingSphere;
  const result = { geometry, triangles: total / 3 };
  byRatio.set(ratio, result);
  return result;
}

/** The meshes a LOD replaces: visible, with triangles, not instanced (an instanced mesh keeps its one geometry). */
export function lodMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverseVisible((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !(o as THREE.InstancedMesh).isInstancedMesh && m.geometry?.attributes?.position) out.push(m);
  });
  return out;
}

/** Swaps every mesh to its LOD at `ratio`; returns the triangle count and a function that puts the originals back. */
export async function applyLod(root: THREE.Object3D, ratio: number): Promise<{ triangles: number; restore: () => void }> {
  const swapped: [THREE.Mesh, THREE.BufferGeometry][] = [];
  let triangles = 0;
  for (const m of lodMeshes(root)) {
    const s = await simplify(m.geometry, ratio);
    swapped.push([m, m.geometry]);
    m.geometry = s.geometry;
    triangles += s.triangles;
  }
  return {
    triangles,
    restore() {
      for (const [m, g] of swapped) m.geometry = g;
    },
  };
}
