import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Reading a .glb's animations without a browser: the JSON chunk carries the scene graph and the
 * animation samplers, the BIN chunk the keyframe data, and both are plain binary — so `import` can
 * pull every clip out at import time and write it beside the GLB as a generated clips module.
 * The generated <name>.asset.js then loads the GLB itself (GLTFLoader) for the meshes and textures.
 */

/** One keyframed track, ready to serialize. Times and values are Float32 (glTF animation data always is). */
export interface GlbTrack {
  /** A PropertyBinding track name, e.g. "Hips.quaternion". */
  name: string;
  times: Float32Array;
  values: Float32Array;
  /** CUBICSPLINE arrives as "linear": three's custom spline interpolant is not importable, so the
   *  import drops the tangents and warns instead. */
  interpolation: "linear" | "step";
}

export interface GlbClip {
  name: string;
  duration: number;
  /** Guessed from the clip name (loops say "loop"); the person or the game can override it. */
  loop: boolean;
  tracks: GlbTrack[];
}

export interface GlbInfo {
  meshes: number;
  materials: number;
  textures: number;
  skins: number;
  triangles: number;
  /** Nodes that shared a name (after sanitising), original name → unique names in scene-traversal
   *  order; the generated asset applies the same renames after load so every track binds to the
   *  right bone. */
  renames: Record<string, string[]>;
  clips: GlbClip[];
  warnings: string[];
}

const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

const TYPE_COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

/** PropertyBinding's node-name sanitising (spaces to underscores, reserved characters dropped), so
 *  track names and node names agree after the generated asset renames duplicates. */
function sanitizeName(name: string): string {
  return name.replace(/\s/g, "_").replace(/[.:{}[\]\/+\-*?()]/g, "");
}

function typedView(bin: ArrayBuffer, componentType: number, byteOffset: number, length: number): ArrayLike<number> {
  switch (componentType) {
    case 5120: return new Int8Array(bin, byteOffset, length);
    case 5121: return new Uint8Array(bin, byteOffset, length);
    case 5122: return new Int16Array(bin, byteOffset, length);
    case 5123: return new Uint16Array(bin, byteOffset, length);
    case 5125: return new Uint32Array(bin, byteOffset, length);
    case 5126: return new Float32Array(bin, byteOffset, length);
    default: throw new Error(`unsupported accessor componentType ${componentType}`);
  }
}

interface JsonGlb {
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: { name?: string; children?: number[] }[];
  meshes?: { primitives?: { attributes?: Record<string, number>; indices?: number }[] }[];
  materials?: unknown[];
  textures?: unknown[];
  skins?: unknown[];
  animations?: {
    name?: string;
    samplers?: { input: number; output: number; interpolation?: string }[];
    channels?: { sampler: number; target: { node: number; path: string } }[];
  }[];
  accessors?: {
    bufferView?: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: string;
    sparse?: { count: number; indices: { bufferView?: number; byteOffset?: number }; values: { bufferView?: number; byteOffset?: number } };
  }[];
  bufferViews?: { byteOffset?: number; byteLength?: number }[];
}

/** One accessor as a Float32Array (the typed array it names, copied; sparse entries applied). */
function readAccessor(json: JsonGlb, bin: ArrayBuffer, index: number): Float32Array {
  const acc = json.accessors?.[index];
  if (!acc) throw new Error(`accessor ${index} missing`);
  const view = json.bufferViews?.[acc.bufferView ?? 0];
  const base = (view?.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const perItem = TYPE_COMPONENTS[acc.type] ?? 0;
  if (!perItem) throw new Error(`accessor ${index}: unsupported type ${acc.type}`);
  const n = acc.count * perItem;
  const raw = typedView(bin, acc.componentType, base, n);
  if (!acc.sparse) return Float32Array.from(raw);
  const s = acc.sparse;
  const indices = typedView(bin, 5125, (json.bufferViews?.[s.indices.bufferView ?? 0]?.byteOffset ?? 0) + (s.indices.byteOffset ?? 0), s.count) as Uint32Array;
  const values = typedView(bin, acc.componentType, (json.bufferViews?.[s.values.bufferView ?? 0]?.byteOffset ?? 0) + (s.values.byteOffset ?? 0), s.count * perItem);
  const out = Float32Array.from(raw);
  for (let k = 0; k < s.count; k++) {
    const at = indices[k] * perItem;
    for (let c = 0; c < perItem; c++) out[at + c] = values[k * perItem + c];
  }
  return out;
}

const TRACK_SUFFIX: Record<string, string> = { translation: "position", rotation: "quaternion", scale: "scale", weights: "morphTargetInfluences" };

/** Node indices in the order GLTFLoader's scene traversal visits them (the default scene, depth
 *  first) — duplicate renames are assigned in this order, and the generated asset applies them the
 *  same way, so track names always meet their bone. */
function sceneOrder(json: JsonGlb): number[] {
  const order: number[] = [];
  const visit = (i: number) => {
    if (order.includes(i)) return; // glTF forbids cycles; stay safe anyway
    order.push(i);
    for (const c of json.nodes?.[i]?.children ?? []) visit(c);
  };
  for (const n of json.scenes?.[json.scene ?? 0]?.nodes ?? []) visit(n);
  return order;
}

/** Everything `import` needs from a .glb: scene totals plus every animation as plain float data. */
export function readGlbInfo(file: string): GlbInfo {
  const buf = readFileSync(file);
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file}: not a .glb (bad magic)`);
  if (buf.readUInt32LE(4) > 2) throw new Error(`${file}: glTF version ${buf.readUInt32LE(4)} is not supported`);
  let json: JsonGlb | null = null;
  let bin: ArrayBuffer | null = null;
  let off = 12;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32LE(off);
    const type = buf.readUInt32LE(off + 4);
    const start = off + 8;
    if (start + len > buf.length) throw new Error(`${file}: chunk past end of file`);
    if (type === CHUNK_JSON) json = JSON.parse(buf.subarray(start, start + len).toString("utf8"));
    else if (type === CHUNK_BIN) {
      // a real copy of exactly these bytes: node buffers share a pooled ArrayBuffer, and every
      // typed view below is built on this one, so it must start at the chunk's own offset zero
      const chunk = buf.subarray(start, start + len);
      bin = chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength);
    }
    off = start + len;
  }
  if (!json) throw new Error(`${file}: no JSON chunk`);
  if (!bin) bin = new ArrayBuffer(0);

  const warnings: string[] = [];

  // Totals for the header's budget and the import summary.
  let triangles = 0;
  for (const m of json.meshes ?? []) {
    for (const p of m.primitives ?? []) {
      if (p.indices !== undefined) triangles += json.accessors?.[p.indices]?.count ?? 0;
      else triangles += json.accessors?.[p.attributes?.POSITION ?? -1]?.count ?? 0;
    }
  }
  triangles = Math.round(triangles / 3);

  // Node names: sanitised; duplicates renamed (every instance, in scene-traversal order) so a
  // track can never bind to the wrong bone — PropertyBinding resolves names, and twins confuse it.
  const nodes = json.nodes ?? [];
  const sanitized = nodes.map((n, i) => sanitizeName(n.name ?? "") || `node_${i}`);
  const counts = new Map<string, number>();
  for (const s of sanitized) counts.set(s, (counts.get(s) ?? 0) + 1);
  const renames: Record<string, string[]> = {};
  const seenSoFar = new Map<string, number>();
  const displayName = new Array<string>(nodes.length);
  for (const i of sceneOrder(json)) {
    const s = sanitized[i];
    if ((counts.get(s) ?? 0) === 1) {
      displayName[i] = s;
      continue;
    }
    const k = (seenSoFar.get(s) ?? 0) + 1;
    seenSoFar.set(s, k);
    displayName[i] = `${s}_${k}`;
    (renames[s] ??= []).push(displayName[i]);
  }
  for (let i = 0; i < nodes.length; i++) if (displayName[i] === undefined) displayName[i] = sanitized[i];
  if (Object.keys(renames).length) {
    warnings.push(`renamed duplicated node names (${Object.keys(renames).length}) so every clip track binds to the right bone`);
    // a renamed name could still collide with some other node's name — check, and say so
    const finalNames = new Set(displayName);
    if (finalNames.size < nodes.length) warnings.push("some node names still collide after renaming; clips may bind to the wrong bone");
  }

  // Animations → clips. Clip names are deduped the same way (a clips object cannot hold twins).
  const clips: GlbClip[] = [];
  const clipSeen = new Map<string, number>();
  (json.animations ?? []).forEach((anim, ai) => {
    const tracks: GlbTrack[] = [];
    let duration = 0;
    for (const ch of anim.channels ?? []) {
      const sampler = anim.samplers?.[ch.sampler];
      const target = ch.target;
      const suffix = TRACK_SUFFIX[target.path];
      if (!sampler || !suffix) {
        warnings.push(`clip "${anim.name ?? ai}": skipped a channel${target.path ? ` on "${target.path}"` : ""} I cannot read`);
        continue;
      }
      const times = readAccessor(json, bin!, sampler.input);
      let values = readAccessor(json, bin!, sampler.output);
      const interpolation: GlbTrack["interpolation"] = (sampler.interpolation ?? "LINEAR") === "STEP" ? "step" : "linear";
      if (sampler.interpolation === "CUBICSPLINE") {
        // glTF packs in-tangent, value, out-tangent per key; keep the values, drop the tangents.
        const per = TYPE_COMPONENTS[json.accessors?.[sampler.output]?.type ?? "SCALAR"] ?? 1;
        const kept = new Float32Array(times.length * per);
        for (let k = 0; k < times.length; k++) kept.set(values.subarray(k * 3 * per + per, k * 3 * per + 2 * per), k * per);
        values = kept;
        warnings.push(`clip "${anim.name ?? ai}": CUBICSPLINE simplified to linear (three's spline interpolant is not importable)`);
      }
      if (times.length === 0) continue;
      duration = Math.max(duration, times[times.length - 1]);
      tracks.push({ name: `${displayName[target.node]}.${suffix}`, times, values, interpolation });
    }
    if (!tracks.length) {
      warnings.push(`clip "${anim.name ?? ai}": no usable channels, skipped`);
      return;
    }
    let name = anim.name?.trim() || `clip_${ai}`;
    const count = (clipSeen.get(name) ?? 0) + 1;
    clipSeen.set(name, count);
    if (count > 1) name = `${name}_${count}`;
    clips.push({ name, duration, loop: /loop/i.test(name), tracks });
  });

  if (!(json.meshes?.length)) warnings.push("the GLB has no meshes");
  return {
    meshes: json.meshes?.length ?? 0,
    materials: json.materials?.length ?? 0,
    textures: json.textures?.length ?? 0,
    skins: json.skins?.length ?? 0,
    triangles,
    renames,
    clips,
    warnings,
  };
}

/**
 * Copies the GLB beside a generated <stem>.asset.js + <stem>.clips.js and writes both. The GLB stays
 * the source of truth for meshes, skins and textures; the clips module carries the keyframes.
 */
export function writeImport(glbFile: string, outDir: string, displayName: string, stem: string, type: string): { info: GlbInfo; files: string[] } {
  const info = readGlbInfo(glbFile);
  mkdirSync(outDir, { recursive: true });
  const glbBasename = path.basename(glbFile);
  const glbDest = path.join(outDir, glbBasename);
  if (path.resolve(glbFile) !== path.resolve(glbDest)) copyFileSync(glbFile, glbDest);

  const files = [path.join(outDir, `${stem}.clips.js`), path.join(outDir, `${stem}.asset.js`)];
  writeFileSync(files[0], clipsModule(info, glbBasename));
  writeFileSync(files[1], assetModule(info, displayName, stem, glbBasename, type));
  return { info, files };
}

/** The generated clips module: one base64 blob of float32 keyframe data plus the track layout. */
function clipsModule(info: GlbInfo, srcName: string): string {
  interface MetaTrack { name: string; i: string; t: number; tl: number; v: number; vl: number }
  const meta: { name: string; d: number; loop: boolean; tracks: MetaTrack[] }[] = [];
  const chunks: Float32Array[] = [];
  let total = 0;
  for (const clip of info.clips) {
    const tracks = clip.tracks.map((t) => {
      const tOff = total;
      chunks.push(t.times);
      total += t.times.length;
      const vOff = total;
      chunks.push(t.values);
      total += t.values.length;
      return { name: t.name, i: t.interpolation, t: tOff, tl: t.times.length, v: vOff, vl: t.values.length };
    });
    meta.push({ name: clip.name, d: clip.duration, loop: clip.loop, tracks });
  }
  const blob = new Float32Array(total);
  let at = 0;
  for (const c of chunks) {
    blob.set(c, at);
    at += c.length;
  }
  const data = Buffer.from(blob.buffer).toString("base64");
  return `// ${srcName} — keyframed clips, extracted at import time by \`draum skap import\`.
// The loop flag is guessed from each clip's name (loops say "loop"); fix it here if one is wrong.
import * as THREE from "three";

const DATA = "${data}";
const META = ${JSON.stringify(meta)};

const RAW = new Float32Array(Uint8Array.from(atob(DATA), (c) => c.charCodeAt(0)).buffer);

function track(t) {
  const times = RAW.subarray(t.t, t.t + t.tl);
  const values = RAW.subarray(t.v, t.v + t.vl);
  const tr = t.name.endsWith(".quaternion")
    ? new THREE.QuaternionKeyframeTrack(t.name, times, values)
    : new THREE.VectorKeyframeTrack(t.name, times, values);
  if (t.i === "step") tr.setInterpolation(THREE.InterpolateDiscrete);
  return tr;
}

export const clips = Object.fromEntries(
  META.map((c) => [c.name, { duration: c.d, loop: c.loop, clip: new THREE.AnimationClip(c.name, c.d, c.tracks.map(track)) }]),
);
`;
}

/** The generated asset module: loads the GLB itself; the clips come from the generated module. */
function assetModule(info: GlbInfo, displayName: string, stem: string, glbBasename: string, type: string): string {
  const budgetTris = Math.max(100, Math.ceil((info.triangles * 1.2) / 100) * 100);
  const budgetMats = Math.max(1, Math.ceil(info.materials * 1.5));
  const tags = ["imported", "rigged", ...(info.clips.length ? ["animated"] : [])];
  const renames = Object.keys(info.renames).length
    ? `
  // nodes that shared a name get unique ones (in scene-traversal order), so every clip track
  // binds to the right bone
  const RENAMES = ${JSON.stringify(info.renames)};
  const seen = {};
  gltf.scene.traverse((o) => {
    const r = RENAMES[o.name];
    if (!r) return;
    const k = seen[o.name] ?? 0;
    o.name = r[k] ?? r[r.length - 1];
    seen[o.name] = k + 1;
  });
`
    : "";
  const clipNote = info.clips.length ? `${info.clips.length} keyframed clips` : "no clips (rigged only)";
  return `// ${displayName} — imported from ${glbBasename} by \`draum skap import\` on ${new Date().toISOString().slice(0, 10)}.
// A rigged, skinned ${type}: ${clipNote}, ${info.triangles} tris, ${info.materials} materials, ${info.textures} textures.
// The loop flag is guessed from each clip's name; fix it in ${stem}.clips.js or per game.
// Regenerate after changing the GLB:  draum skap import "<the glb>" --out <folder> --name ${displayName}
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clips } from "./${stem}.clips.js";

export const asset = {
  format: 1,
  type: ${JSON.stringify(type)},
  name: ${JSON.stringify(displayName)},
  tags: ${JSON.stringify(tags)},
  budget: { triangles: ${budgetTris}, materials: ${budgetMats} },
};

export { clips };

export default async function build() {
  const buf = await (await fetch(new URL("./${glbBasename}", import.meta.url))).arrayBuffer();
  const gltf = await new GLTFLoader().parseAsync(buf, "");${renames}
  return gltf.scene;
}
`;
}