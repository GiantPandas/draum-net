import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { statusOf, type Problem, type Status } from "../runtime/index.js";
import { applyLod } from "./lod.js";
import type { Model } from "./model.js";
import { boundsOf } from "./stage.js";
import { lengthText, sizeText } from "./views.js";

type ManifoldWasm = Awaited<ReturnType<typeof import("manifold-3d").default>>;
let manifold: Promise<ManifoldWasm> | null = null;
function loadManifold(): Promise<ManifoldWasm> {
  manifold ??= import("manifold-3d").then(async (m) => {
    const wasm = await m.default();
    wasm.setup();
    return wasm;
  });
  return manifold;
}

export function triangles(o: THREE.Object3D): number {
  const m = o as THREE.Mesh;
  if (!m.isMesh || !m.geometry?.attributes?.position) return 0;
  const g = m.geometry;
  const n = (g.index ? g.index.count : g.attributes.position.count) / 3;
  return Math.floor(n) * ((o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh).count : 1);
}

export interface Solidity {
  /** Watertight as manifold-3d sees it: a closed, consistently oriented 2-manifold. */
  closed: boolean;
  openEdges: number;
  /** Edges shared by more than two triangles. */
  overEdges: number;
  /** Signed volume in m³; negative when the mesh is inside out. */
  volume: number;
  reason?: string;
}

/** The mesh in world space as positions + index, with only coincident vertices merged. */
function indexed(mesh: THREE.Mesh): { positions: Float32Array; index: Uint32Array } {
  let g = mesh.geometry.clone();
  for (const name of Object.keys(g.attributes)) if (name !== "position") g.deleteAttribute(name);
  g.morphAttributes = {};
  g.applyMatrix4(mesh.matrixWorld);
  g = mergeVertices(g, 1e-7);
  const positions = new Float32Array(g.attributes.position.array as ArrayLike<number>);
  const index = new Uint32Array(g.index!.array as ArrayLike<number>);
  return { positions, index };
}

export async function solidity(mesh: THREE.Mesh): Promise<Solidity> {
  mesh.updateMatrixWorld(true);
  const { positions, index } = indexed(mesh);
  const edges = new Map<number, number>();
  const n = positions.length / 3;
  let volume = 0;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let t = 0; t < index.length; t += 3) {
    const i = index[t], j = index[t + 1], k = index[t + 2];
    for (const [p, q] of [[i, j], [j, k], [k, i]]) {
      const key = Math.min(p, q) * n + Math.max(p, q);
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
    a.fromArray(positions, i * 3);
    b.fromArray(positions, j * 3);
    c.fromArray(positions, k * 3);
    volume += a.dot(b.cross(c)) / 6;
  }
  let openEdges = 0;
  let overEdges = 0;
  for (const count of edges.values()) {
    if (count === 1) openEdges++;
    else if (count > 2) overEdges++;
  }
  const wasm = await loadManifold();
  const m = new wasm.Mesh({ numProp: 3, vertProperties: positions, triVerts: index });
  m.merge();
  try {
    const solid = new wasm.Manifold(m);
    const status = solid.status();
    solid.delete();
    const ok = String(status) === "NoError" || (status as unknown as { value?: number })?.value === 0;
    return { closed: ok, openEdges, overEdges, volume, reason: ok ? undefined : String(status) };
  } catch (e) {
    return { closed: false, openEdges, overEdges, volume, reason: (e as Error).message || String(e) };
  }
}

const MAPS = ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "aoMap", "alphaMap", "bumpMap", "displacementMap", "lightMap", "specularMap"] as const;

function materialsOf(o: THREE.Object3D): THREE.Material[] {
  const m = (o as THREE.Mesh).material;
  return !m ? [] : Array.isArray(m) ? m : [m];
}

function texturesOf(m: THREE.Material): THREE.Texture[] {
  const out: THREE.Texture[] = [];
  for (const k of MAPS) {
    const t = (m as unknown as Record<string, unknown>)[k] as THREE.Texture | null | undefined;
    if (t && (t as THREE.Texture).isTexture) out.push(t);
  }
  return out;
}

function imageSize(t: THREE.Texture): [number, number] | null {
  const img = t.image as { width?: number; height?: number } | undefined;
  return img && typeof img.width === "number" && typeof img.height === "number" ? [img.width, img.height] : null;
}

const pow2 = (n: number) => n > 0 && (n & (n - 1)) === 0;

function describeMaterial(list: THREE.Material[]): string {
  return list
    .map((x) => {
      const color = (x as THREE.MeshStandardMaterial).color;
      const maps = texturesOf(x).length;
      return `${x.type}${color ? ` #${color.getHexString()}` : ""}${maps ? ` +${maps} map${maps > 1 ? "s" : ""}` : ""}${(x as THREE.MeshStandardMaterial).vertexColors ? " vertex colours" : ""}${x.transparent && x.opacity < 1 ? ` α${x.opacity}` : ""}`;
    })
    .join(", ");
}

export interface Report {
  /** The part tree. */
  lines: string[];
  /** Totals, budget, pivot, LODs and clips, one per line. */
  stats: string[];
  problems: Problem[];
  status: Status;
  triangles: number;
  meshes: number;
  drawCalls: number;
  size: string;
}

const MAX_LINES = 80;
const fmt = (n: number) => n.toLocaleString("en");

/**
 * The asset as text for the AI and the manifest: the part tree, its totals against its budget, the pivot, LODs and
 * clips, and what looks wrong. Build-level errors (NaN, bad skins) already stopped the load; these are warnings and
 * notes.
 */
export async function inspect(model: Model): Promise<Report> {
  const { root, header } = model;
  model.pose(null);
  root.updateMatrixWorld(true);
  const problems: Problem[] = model.problems.filter((p) => p.level !== "error");
  const warn = (message: string) => problems.push({ level: "warning", message });
  const note = (message: string) => problems.push({ level: "note", message });
  const lines: string[] = [];
  let total = 0;
  let meshes = 0;
  let drawCalls = 0;
  let unnamed = 0;
  let hidden = 0;
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const bones = new Set<THREE.Bone>();
  const label = (o: THREE.Object3D) => (o.name ? `"${o.name}"` : `a ${o.type} under "${o.parent?.name || "root"}"`);

  const walk = (o: THREE.Object3D, depth: number) => {
    if (!o.visible) {
      hidden++;
      return;
    }
    const tris = triangles(o);
    total += tris;
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    const isGeom = !!g?.attributes?.position;
    const isMesh = !!(o as THREE.Mesh).isMesh;
    const mats = materialsOf(o);
    if (isMesh) {
      meshes++;
      drawCalls += Array.isArray((o as THREE.Mesh).material) && g!.groups.length ? g!.groups.length : 1;
      for (const m of mats) {
        materials.add(m);
        const maps = texturesOf(m);
        for (const t of maps) textures.add(t);
        if (maps.length && !g!.attributes.uv) warn(`${label(o)}: its material has a texture but the mesh has no UVs, so the texture cannot show`);
      }
      if (!g!.attributes.normal) warn(`${label(o)}: no normals, so it lights wrong; call geometry.computeVertexNormals()`);
    }
    const sm = o as THREE.SkinnedMesh;
    if (sm.isSkinnedMesh) for (const b of sm.skeleton?.bones ?? []) bones.add(b);
    if (isGeom && !o.name) unnamed++;
    if (lines.length < MAX_LINES) {
      const parts = [`${"  ".repeat(depth)}${o.type} ${o.name ? `"${o.name}"` : "(unnamed)"}`];
      if (isGeom) {
        if (tris) parts.push(`${fmt(tris)} tris`);
        parts.push(sizeText(boundsOf(o)));
        if (!g!.attributes.uv && isMesh) parts.push("no UVs");
        if (sm.isSkinnedMesh) parts.push(`skinned to ${sm.skeleton?.bones.length ?? 0} bones`);
        const mat = describeMaterial(mats);
        if (mat) parts.push(mat);
      } else if (o.children.length) {
        parts.push(`${o.children.length} children`);
      }
      lines.push(parts.join("  "));
    } else if (lines.length === MAX_LINES) {
      lines.push("  … (more parts not listed)");
    }
    for (const c of o.children) walk(c, depth + 1);
  };
  walk(root, 0);

  // Textures: their sizes and what they cost in GPU memory (RGBA8 with mipmaps).
  let texMem = 0;
  let largest = 0;
  for (const t of textures) {
    const size = imageSize(t);
    if (!size) continue;
    const [w, h] = size;
    largest = Math.max(largest, w, h);
    texMem += w * h * 4 * 1.33;
    const name = t.name ? `"${t.name}"` : "a texture";
    if (!pow2(w) || !pow2(h)) note(`${name} is ${w}×${h}: engines prefer power-of-two sides (256, 512, 1024…) for mipmaps and compression`);
    if (header.budget.texture === undefined && Math.max(w, h) > 4096) warn(`${name} is ${w}×${h}: larger than most engines take (4096)`);
  }

  const stats: string[] = [];
  stats.push(
    `totals: ${fmt(total)} tris, ${meshes} mesh(es), ${drawCalls} draw call(s), ${materials.size} material(s), ${textures.size} texture(s)${textures.size ? ` (largest ${largest} px, ${(texMem / 1048576).toFixed(1)} MB with mips)` : ""}${bones.size ? `, ${bones.size} bones` : ""}`,
  );

  // Budget.
  const b = header.budget;
  const over: [string, number, number | undefined][] = [
    ["triangles", total, b.triangles],
    ["draw calls", drawCalls, b.drawCalls],
    ["materials", materials.size, b.materials],
    ["texture size", largest, b.texture],
    ["bones", bones.size, b.bones],
  ];
  const set = over.filter(([, , lim]) => lim !== undefined);
  if (set.length) {
    stats.push(`budget: ${set.map(([n, v, lim]) => `${n} ${fmt(v)}/${fmt(lim!)}${v > lim! ? " OVER" : ""}`).join(", ")}`);
    for (const [n, v, lim] of set) if (v > lim!) warn(`over budget: ${n} ${fmt(v)} > ${fmt(lim!)}`);
  }

  // Pivot and scale: an asset stands on y = 0, centred on the origin, at real-world size.
  const box = boundsOf(root);
  if (!box.isEmpty()) {
    const size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    const span = Math.max(size.x, size.y, size.z);
    stats.push(`pivot: base at y = ${lengthText(box.min.y)}, centre (x ${lengthText(c.x)}, z ${lengthText(c.z)})`);
    if (Math.abs(box.min.y) > Math.max(size.y * 0.01, 1e-4)) warn(`the base is at y = ${lengthText(box.min.y)}: an asset stands on y = 0, its pivot`);
    if (Math.abs(c.x) > Math.max(size.x, size.z) * 0.05 || Math.abs(c.z) > Math.max(size.x, size.z) * 0.05) {
      note(`the pivot is off the base centre by x ${lengthText(c.x)}, z ${lengthText(c.z)} (right for a door on its hinge, not for most props)`);
    }
    if (span > 200) warn(`it is ${lengthText(span)} across: if it was built in millimetres, say units: 'mm' in the header`);
    else if (span < 0.005) warn(`it is ${lengthText(span)} across: units are metres (a chair is about 0.9 m tall)`);
  }

  // Solids: inside-out meshes always; watertightness matters for printable parts.
  const meshList: THREE.Mesh[] = [];
  root.traverseVisible((o) => {
    if ((o as THREE.Mesh).isMesh && !(o as THREE.InstancedMesh).isInstancedMesh && !(o as THREE.SkinnedMesh).isSkinnedMesh && triangles(o) > 0) meshList.push(o as THREE.Mesh);
  });
  const solids: [THREE.Mesh, Solidity][] = [];
  for (const m of meshList.slice(0, 200)) solids.push([m, await solidity(m)]);
  const open = solids.filter(([, s]) => !s.closed);
  for (const [m, s] of solids) if (s.closed && s.volume < 0) warn(`${label(m)}: inside out (faces wound the wrong way, normals point in)`);
  if (header.type === "part") {
    for (const [m, s] of open) {
      const why = [s.openEdges ? `${s.openEdges} open edges` : "", s.overEdges ? `${s.overEdges} edges shared by 3+ faces` : "", !s.openEdges && !s.overEdges && s.reason ? s.reason : ""].filter(Boolean).join(", ");
      warn(`${label(m)}: not watertight${why ? ` (${why})` : ""}, so it will not print; build it with manifold-3d`);
    }
  }
  if (solids.length) stats.push(`watertight: ${solids.length - open.length} of ${solids.length} meshes`);

  // LODs the asset asks for, as they come out.
  for (const [i, ratio] of header.lods.entries()) {
    const lod = await applyLod(root, ratio);
    lod.restore();
    stats.push(`LOD${i + 1} (${Math.round(ratio * 100)}%): ${fmt(lod.triangles)} tris`);
    if (total && lod.triangles / total > ratio * 1.5) note(`LOD${i + 1} only came down to ${Math.round((lod.triangles / total) * 100)}%: the shape would move too much to go lower`);
  }

  if (model.clips.length) stats.push(`clips: ${model.clips.map((c) => `${c.name} ${c.duration} s${c.loop ? " loop" : ""}`).join(", ")}`);
  if (unnamed) note(`${unnamed} part(s) have no name; name parts (mesh.name = 'lid') so notes, clips and engines can find them`);
  if (hidden) note(`${hidden} hidden object(s) left out`);
  return { lines, stats, problems, status: statusOf(problems), triangles: total, meshes, drawCalls, size: sizeText(box) };
}
