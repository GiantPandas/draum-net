import * as THREE from "three";
import { readParamSpecs, resolveParams, type ParamSpecs, type ParamValue } from "./params.js";

import { readHeader, statusOf, UNIT_SCALE, type Header, type Problem, type Status } from "./header.js";

export { coerce, readParamSpecs, resolveParams, type ParamSpec, type ParamSpecs, type ParamValue } from "./params.js";
export { hashSources } from "./hash.js";
export { ASSET_TYPES, FORMAT, readHeader, statusOf, type Budget, type Header, type Level, type Problem, type Status, type Units } from "./header.js";

/**
 * The skap runtime: loads an asset file (`*.asset.js`, a plain three.js module) as an asset. The viewer, the CLI's
 * render page and a game all load assets through this, so they build the same thing.
 *
 *   import { load, loadSafe } from 'skap/runtime';
 *   const c = await load(await import('./chest.asset.js'), { width: 1.2 });
 *   scene.add(c.root);
 *   c.pose('open', 0.4);
 *
 *   const s = await loadSafe(() => import('./chest.asset.js'));   // never throws; a broken asset is a placeholder
 */


export interface ClipInfo {
  name: string;
  duration: number;
  fps: number;
  loop: boolean;
}

type Build = (params: Record<string, ParamValue>) => unknown;
type Animate = (root: THREE.Object3D, t: number, params: Record<string, ParamValue>) => void;

/** An asset file's exports, as `import * as chest from './chest.asset.js'` gives them. */
export interface AssetModule {
  asset?: unknown;
  default?: unknown;
  params?: unknown;
  clips?: unknown;
  [other: string]: unknown;
}

export interface Asset {
  header: Header;
  /** The built model, in metres. Add it to a scene. */
  root: THREE.Object3D;
  specs: ParamSpecs;
  /** The values it was built with: every param, clamped, defaults filled in. */
  values: Record<string, ParamValue>;
  clips: ClipInfo[];
  /** Warnings and notes from loading (a broken asset throws instead). */
  problems: Problem[];
  status: Status;
  buildMs: number;
  /** Puts every object back in its rest pose, then runs the clip at time t (seconds). `pose(null)` is the rest pose. */
  pose(clip: string | null, t?: number): void;
  /** Keyframed AnimationClips of the model's clips (all, or the ones named), for an AnimationMixer on `root`. */
  bake(names?: string[]): THREE.AnimationClip[];
  /** Builds again from the same module with other values. */
  rebuild(values?: Record<string, unknown>): Promise<Asset>;
}

interface ClipDef extends ClipInfo {
  /** Procedural: called with the built root every frame. */
  animate?: Animate;
  /** Keyframed (e.g. from an imported GLB): scrubbed through an AnimationMixer instead. */
  clip?: THREE.AnimationClip;
}

function readClips(raw: unknown, mod: AssetModule, warning: (m: string) => void): ClipDef[] {
  if (raw === undefined) {
    if (typeof mod.animate === "function") {
      warning("animate() is not used: name each animation, e.g. export const clips = { spin: { duration: 4, animate(root, t, params) { … } } }");
    }
    return [];
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    warning("clips must be an object of { name: { duration, animate(root, t, params) } }");
    return [];
  }
  const out: ClipDef[] = [];
  for (const [name, c] of Object.entries(raw as Record<string, unknown>)) {
    const d = c as Partial<ClipDef> | null;
    if (!d || typeof d !== "object") {
      warning(`clip "${name}": needs animate(root, t, params) or a keyframed clip`);
      continue;
    }
    const hasAnimate = typeof d.animate === "function";
    // AnimationClip carries no is-flag (and no evaluate method in r187), so a clip is anything
    // with a tracks array and a duration.
    const hasClip = !!d.clip && typeof d.clip === "object" && Array.isArray((d.clip as { tracks?: unknown }).tracks) && typeof (d.clip as { duration?: unknown }).duration === "number";
    if (!hasAnimate && !hasClip) {
      warning(`clip "${name}": needs animate(root, t, params) or a keyframed THREE.AnimationClip`);
      continue;
    }
    const duration = typeof d.duration === "number" && d.duration > 0 ? d.duration : hasClip ? (d.clip as THREE.AnimationClip).duration : 0;
    if (!(duration > 0)) {
      warning(`clip "${name}": needs a duration in seconds above 0`);
      continue;
    }
    const fps = typeof d.fps === "number" && d.fps > 0 ? Math.min(Math.round(d.fps), 120) : 30;
    out.push({ name, duration: Math.min(duration, 600), fps, loop: d.loop === true, ...(hasAnimate ? { animate: d.animate } : {}), ...(hasClip ? { clip: d.clip } : {}) });
  }
  return out;
}

function asObject(out: unknown, values: Record<string, ParamValue>): THREE.Object3D {
  if (out && (out as THREE.Object3D).isObject3D) return out as THREE.Object3D;
  if (out && (out as THREE.BufferGeometry).isBufferGeometry) {
    const color = typeof values.color === "string" ? values.color : "#b8bcc4";
    return new THREE.Mesh(out as THREE.BufferGeometry, new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.1 }));
  }
  throw new AssetError([{ level: "error", message: `build() must return a THREE.Object3D (Mesh, Group…) or a THREE.BufferGeometry, got ${out === null ? "null" : typeof out}` }]);
}

/** Thrown by load() for a broken asset. `cause` is the error build() threw, when it threw one. */
export class AssetError extends Error {
  constructor(
    public problems: Problem[],
    options?: { cause?: unknown },
  ) {
    super(problems.filter((p) => p.level === "error").map((p) => p.message).join("; ") || "broken asset", options);
    this.name = "AssetError";
  }
}

/**
 * The build-level checks, cheap enough for a game at load: no NaN or infinite positions, indices in range, something
 * to draw, and skins that hold together (bone indices in range, weights that sum to 1).
 */
export function validate(root: THREE.Object3D, type?: string): Problem[] {
  const problems: Problem[] = [];
  const label = (o: THREE.Object3D) => (o.name ? `"${o.name}"` : `a ${o.type} under "${o.parent?.name || "root"}"`);
  let drawable = 0;
  let skinned = 0;
  root.traverse((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    const pos = g?.attributes?.position;
    if (!g || !pos) return;
    for (let i = 0; i < pos.count * pos.itemSize; i++) {
      const v = pos.array[i];
      if (!Number.isFinite(v)) {
        problems.push({ level: "error", message: `${label(o)}: positions contain NaN or Infinity` });
        break;
      }
    }
    if (g.index) {
      const idx = g.index.array;
      for (let i = 0; i < idx.length; i++) {
        if (idx[i] >= pos.count) {
          problems.push({ level: "error", message: `${label(o)}: index ${idx[i]} points past the ${pos.count} vertices` });
          break;
        }
      }
    }
    const count = g.index ? g.index.count : pos.count;
    if (count > 0) drawable++;
    else if ((o as THREE.Mesh).isMesh) problems.push({ level: "warning", message: `${label(o)}: empty geometry (no triangles)` });
    const sm = o as THREE.SkinnedMesh;
    if (!sm.isSkinnedMesh) return;
    skinned++;
    const bones = sm.skeleton?.bones ?? [];
    const si = g.attributes.skinIndex;
    const sw = g.attributes.skinWeight;
    if (!bones.length) problems.push({ level: "error", message: `${label(o)}: a skinned mesh with no skeleton bound (call mesh.bind(skeleton))` });
    else if (!si || !sw) problems.push({ level: "error", message: `${label(o)}: a skinned mesh without skinIndex and skinWeight attributes` });
    else {
      let badIndex = 0;
      let badSum = 0;
      for (let v = 0; v < pos.count; v++) {
        let sum = 0;
        for (let k = 0; k < sw.itemSize; k++) {
          const w = sw.getComponent(v, k);
          sum += w;
          if (w > 0 && si.getComponent(v, k) >= bones.length) badIndex++;
        }
        if (Math.abs(sum - 1) > 1e-3) badSum++;
      }
      if (badIndex) problems.push({ level: "error", message: `${label(o)}: ${badIndex} skin weight(s) name a bone past the skeleton's ${bones.length}` });
      if (badSum) problems.push({ level: "error", message: `${label(o)}: skin weights of ${badSum} vertices do not sum to 1` });
      const outside = bones.filter((b) => {
        for (let p: THREE.Object3D | null = b; p; p = p.parent) if (p === root) return false;
        return true;
      });
      if (outside.length) problems.push({ level: "error", message: `${label(o)}: ${outside.length} bone(s) are not in the asset (add the skeleton's root bone under the asset)` });
    }
  });
  if (!drawable) problems.push({ level: "error", message: "the asset has nothing to draw (no geometry with triangles, lines or points)" });
  if ((type === "character" || type === "creature") && !skinned) {
    problems.push({ level: "warning", message: `a ${type} without a skeleton: nothing for bones to move (skap/kit: skeleton() and skin())` });
  }
  return problems;
}

interface Rest {
  o: THREE.Object3D;
  p: THREE.Vector3;
  q: THREE.Quaternion;
  s: THREE.Vector3;
  v: boolean;
}

/** Builds an asset module. A broken asset throws an AssetError with its problems (and build()'s own error as cause). */
export async function load(mod: AssetModule, values: Record<string, unknown> = {}): Promise<Asset> {
  const { header, problems } = readHeader(mod.asset);
  if (typeof mod.default !== "function") {
    problems.push({ level: "error", message: "an asset needs `export default function build(params) { … }` returning a THREE.Object3D or BufferGeometry" });
  }
  if (!header || problems.some((p) => p.level === "error")) throw new AssetError(problems);
  const warning = (message: string) => problems.push({ level: "warning", message });
  const { specs, errors } = readParamSpecs(mod.params);
  for (const e of errors) warning(e);
  const clips = readClips(mod.clips, mod, warning);
  const resolved = resolveParams(specs, values);

  const started = performance.now();
  let built: unknown;
  try {
    built = await (mod.default as Build)({ ...resolved });
  } catch (e) {
    throw new AssetError([...problems, { level: "error", message: `build() threw: ${(e as Error)?.message ?? String(e)}` }], { cause: e });
  }
  const root = asObject(built, resolved);
  const buildMs = performance.now() - started;
  if (header.units !== "m") root.scale.multiplyScalar(UNIT_SCALE[header.units]);
  root.updateMatrixWorld(true);
  problems.push(...validate(root, header.type));
  if (problems.some((p) => p.level === "error")) throw new AssetError(problems);

  const rest: Rest[] = [];
  root.traverse((o) => rest.push({ o, p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone(), v: o.visible }));
  const toRest = () => {
    for (const r of rest) {
      r.o.position.copy(r.p);
      r.o.quaternion.copy(r.q);
      r.o.scale.copy(r.s);
      r.o.visible = r.v;
    }
  };

  // Keyframed clips are scrubbed through one mixer on the built root: pose() resets to rest first,
  // then the running action writes the bone transforms the clip keyframes. One action per clip,
  // only the requested one ever runs.
  let mixer: THREE.AnimationMixer | null = null;
  const actions = new Map<string, THREE.AnimationAction>();
  const poseKeyframed = (def: ClipDef, t: number) => {
    if (!mixer) mixer = new THREE.AnimationMixer(root);
    let action = actions.get(def.name);
    if (!action) {
      action = mixer.clipAction(def.clip as THREE.AnimationClip);
      action.setLoop(def.loop ? THREE.LoopRepeat : THREE.LoopOnce, def.loop ? Infinity : 1);
      if (!def.loop) action.clampWhenFinished = true;
      actions.set(def.name, action);
    }
    for (const [n, a] of actions) if (n !== def.name) a.stop();
    // reset(), not play(): a LoopOnce action that reached its end is paused, and play() does not
    // clear paused — reset() is the only way back, so scrubbing survives a clip that finished once.
    action.reset();
    action.play();
    mixer.setTime(t);
  };

  const asset: Asset = {
    header,
    root,
    specs,
    values: resolved,
    clips: clips.map(({ name, duration, fps, loop }) => ({ name, duration, fps, loop })),
    problems,
    status: statusOf(problems),
    buildMs,
    pose(name, t = 0) {
      toRest();
      if (name !== null) {
        const clip = clips.find((c) => c.name === name);
        if (!clip) throw new Error(`no clip "${name}"; clips: ${clips.map((c) => c.name).join(", ") || "(none)"}`);
        if (clip.animate) clip.animate(root, t, resolved);
        else poseKeyframed(clip, t);
      }
      root.updateMatrixWorld(true);
    },
    bake(names) {
      return bakeClips(asset, { names });
    },
    rebuild: (next = {}) => load(mod, next),
  };
  return asset;
}

export interface BakeOptions {
  names?: string[];
  /** The object a track should name, for each object of the asset (an exporter's copy); the object itself by default. */
  target?: (o: THREE.Object3D) => THREE.Object3D | undefined;
  /** Objects sampled in world space instead of local (an exporter's parts taken out of their parents). */
  world?: Set<THREE.Object3D>;
}

/**
 * Samples clips frame by frame into AnimationClips: every object whose transform changes gets position, rotation or
 * scale keyframes. Tracks name objects by uuid, which three.js resolves, so unnamed or same-named parts still animate.
 */
export function bakeClips(asset: Asset, opts: BakeOptions = {}): THREE.AnimationClip[] {
  const objects: THREE.Object3D[] = [];
  asset.root.traverse((o) => objects.push(o));
  const out: THREE.AnimationClip[] = [];
  const m = new THREE.Matrix4();
  for (const clip of asset.clips) {
    if (opts.names && !opts.names.includes(clip.name)) continue;
    const frames = Math.min(Math.round(clip.duration * clip.fps), 3600) + 1;
    const times = new Float32Array(frames);
    const samples = objects.map(() => ({ p: [] as number[], q: [] as number[], s: [] as number[] }));
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    for (let f = 0; f < frames; f++) {
      const t = Math.min(f / clip.fps, clip.duration);
      times[f] = t;
      asset.pose(clip.name, t);
      objects.forEach((o, i) => {
        if (opts.world?.has(o)) {
          m.copy(o.matrixWorld).decompose(pos, quat, scl);
        } else {
          pos.copy(o.position);
          quat.copy(o.quaternion);
          scl.copy(o.scale);
        }
        samples[i].p.push(pos.x, pos.y, pos.z);
        samples[i].q.push(quat.x, quat.y, quat.z, quat.w);
        samples[i].s.push(scl.x, scl.y, scl.z);
      });
    }
    const changes = (v: number[], k: number) => v.some((x, i) => Math.abs(x - v[i % k]) > 1e-6);
    const tracks: THREE.KeyframeTrack[] = [];
    objects.forEach((o, i) => {
      const target = opts.target ? opts.target(o) : o;
      if (!target) return;
      const s = samples[i];
      if (changes(s.p, 3)) tracks.push(new THREE.VectorKeyframeTrack(`${target.uuid}.position`, times, s.p));
      if (changes(s.q, 4)) tracks.push(new THREE.QuaternionKeyframeTrack(`${target.uuid}.quaternion`, times, s.q));
      if (changes(s.s, 3)) tracks.push(new THREE.VectorKeyframeTrack(`${target.uuid}.scale`, times, s.s));
    });
    if (tracks.length) out.push(new THREE.AnimationClip(clip.name, clip.duration, tracks));
  }
  asset.pose(null);
  return out;
}

export interface SafeResult {
  status: Status;
  problems: Problem[];
  /** The asset, unless it is broken. */
  asset: Asset | null;
  /** What to put in the scene: the asset's root, or a placeholder when it is broken. */
  root: THREE.Object3D;
}

/**
 * Loads an asset and never throws: a broken asset (a file that does not import, a bad header, a build that throws or
 * makes bad geometry) comes back as `status: 'broken'` with its problems and a placeholder to show in its place. Pass a
 * function that imports the file (`() => import('./chest.asset.js')`) so that import errors are caught too.
 */
export async function loadSafe(source: AssetModule | (() => Promise<AssetModule>), values: Record<string, unknown> = {}): Promise<SafeResult> {
  try {
    const mod = typeof source === "function" ? await source() : source;
    const asset = await load(mod, values);
    return { status: asset.status, problems: asset.problems, asset, root: asset.root };
  } catch (e) {
    const problems = e instanceof AssetError ? e.problems : [{ level: "error" as const, message: `the asset did not import: ${(e as Error)?.message ?? String(e)}` }];
    return { status: "broken", problems, asset: null, root: placeholder(problems.find((p) => p.level === "error")?.message ?? "broken asset") };
  }
}

/** A red wire box, 1 m, standing on y = 0, labelled with the problem when the page has a DOM. */
export function placeholder(message: string): THREE.Object3D {
  const group = new THREE.Group();
  group.name = "broken-asset";
  group.userData.broken = message;
  const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xff3344, wireframe: true }));
  box.position.y = 0.5;
  group.add(box);
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#3a0d12";
    ctx.fillRect(0, 0, 512, 128);
    ctx.fillStyle = "#ffd6da";
    ctx.font = "24px sans-serif";
    const words = `broken: ${message}`.split(" ");
    let line = "";
    let y = 34;
    for (const w of words) {
      if (ctx.measureText(line + w).width > 480 && line) {
        ctx.fillText(line, 16, y);
        line = "";
        y += 30;
        if (y > 124) break;
      }
      line += w + " ";
    }
    if (y <= 124) ctx.fillText(line, 16, y);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture }));
    label.scale.set(1.6, 0.4, 1);
    label.position.y = 1.35;
    group.add(label);
  }
  return group;
}
