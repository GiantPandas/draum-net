import * as THREE from "three";
import { exportModel, toBase64, type ExportOptions, type Format } from "./exporters.js";
import { inspect } from "./inspect.js";
import { applyLod } from "./lod.js";
import { loadModel, locate, ModelFailure, poseAt, type Model, type ModelError } from "./model.js";
import { boundsOf, Stage, type Preset, type ViewMode } from "./stage.js";
import { cameraFor, renderTiles, type ViewSpec } from "./views.js";

/**
 * The page the CLI drives in a headless Chromium: it loads an asset, and renders, inspects, animates and exports it.
 * Playwright calls `window.skap`; every call answers JSON.
 */

const canvas = document.createElement("canvas");
document.body.appendChild(canvas);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
const stage = new Stage(renderer);
let model: Model | null = null;
/** Per clip: the bounds over the whole clip, so the camera holds still across its frames. */
const clipBoxes = new Map<string, THREE.Box3>();

type Result<T> = ({ ok: true } & T) | { ok: false; error: ModelError; problems?: unknown };

async function guard<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, ...(await fn()) };
  } catch (e) {
    if (e instanceof ModelFailure) return { ok: false, error: e.detail, problems: e.problems };
    return { ok: false, error: locate(e) };
  }
}

function need(): Model {
  if (!model) throw new Error("no model loaded");
  return model;
}

function needClip(m: Model, clip: string) {
  const c = m.clips.find((x) => x.name === clip);
  if (!c) throw new Error(m.clips.length ? `no clip "${clip}"; clips: ${m.clips.map((x) => x.name).join(", ")}` : `${m.entry} has no clips (export const clips = { open: { duration: 1, animate(root, t) { … } } })`);
  return c;
}

function png(c: HTMLCanvasElement): string {
  return c.toDataURL("image/png").split(",")[1];
}

function clipBounds(m: Model, clip: string): THREE.Box3 {
  let box = clipBoxes.get(clip);
  if (box) return box;
  box = new THREE.Box3();
  const { duration } = needClip(m, clip);
  for (let i = 0; i <= 24; i++) {
    poseAt(m, clip, (duration * i) / 24);
    box.union(boundsOf(m.root));
  }
  poseAt(m, null);
  clipBoxes.set(clip, box);
  return box;
}

/** The skeletons of the model drawn over it, while `fn` runs. */
async function withBones<T>(m: Model, on: boolean | undefined, fn: () => Promise<T> | T): Promise<T> {
  if (!on) return fn();
  const helpers: THREE.SkeletonHelper[] = [];
  m.root.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh && !helpers.some((h) => h.bones[0] === (o as THREE.SkinnedMesh).skeleton.bones[0])) {
      const h = new THREE.SkeletonHelper((o as THREE.SkinnedMesh).skeleton.bones[0]);
      (h.material as THREE.LineBasicMaterial).depthTest = false;
      (h.material as THREE.LineBasicMaterial).linewidth = 2;
      stage.overlay.add(h);
      helpers.push(h);
    }
  });
  if (!helpers.length) throw new Error("the model has no skeleton to show");
  try {
    return await fn();
  } finally {
    for (const h of helpers) {
      h.removeFromParent();
      h.dispose();
    }
  }
}

/** A LOD level of the model in place, while `fn` runs. */
async function withLod<T>(m: Model, level: number | undefined, fn: (triangles: number | null) => Promise<T> | T): Promise<T> {
  if (!level) return fn(null);
  const ratio = m.header.lods[level - 1];
  if (ratio === undefined) throw new Error(m.header.lods.length ? `no LOD${level}; the asset has LOD1–LOD${m.header.lods.length}` : "the asset has no LODs; add lods: [0.5, 0.2] to its header");
  const lod = await applyLod(m.root, ratio);
  try {
    return await fn(lod.triangles);
  } finally {
    lod.restore();
  }
}

interface Look {
  mode: ViewMode;
  size: number;
  bones?: boolean;
  lod?: number;
}

const api = {
  async load(entry: string, gen: number, values: Record<string, unknown>, look: { preset?: Preset; exposure?: number; grid?: boolean }) {
    return guard(async () => {
      model = null;
      clipBoxes.clear();
      stage.setModel(null);
      const m = await loadModel(entry, gen, values);
      stage.setPreset(look.preset ?? "studio");
      stage.exposure = look.exposure ?? 1;
      stage.setGrid(look.grid ?? true);
      stage.setModel(m.root);
      model = m;
      return { header: m.header, specs: m.specs, values: m.values, problems: m.problems, clips: m.clips, buildMs: Math.round(m.buildMs) };
    });
  },

  async render(views: ViewSpec[], opts: Look & { clip?: string; t?: number }) {
    return guard(async () => {
      const m = need();
      if (opts.clip) needClip(m, opts.clip);
      poseAt(m, opts.clip ?? null, opts.t ?? 0);
      return withLod(m, opts.lod, (lodTris) =>
        withBones(m, opts.bones, () => {
          stage.fit();
          const caption = [opts.clip ? `${opts.clip} t = ${(opts.t ?? 0).toFixed(2)} s` : "", opts.lod ? `LOD${opts.lod} ${lodTris?.toLocaleString("en")} tris` : ""].filter(Boolean).join(" · ");
          const c = renderTiles(stage, views, { size: opts.size, mode: opts.mode, caption: caption || undefined });
          poseAt(m, null);
          return { png: png(c), width: c.width, height: c.height, size: stage.bounds.isEmpty() ? null : stage.bounds.getSize(new THREE.Vector3()).toArray(), lodTriangles: lodTris };
        }),
      );
    });
  },

  async check() {
    return guard(async () => ({ report: await inspect(need()) }));
  },

  async exportModel(format: Format, opts: ExportOptions) {
    return guard(async () => {
      const out = await exportModel(need(), format, opts);
      return { ...out, bytes: undefined, base64: toBase64(out.bytes), length: out.bytes.length };
    });
  },

  /** A small iso render for the manifest's thumbnail. */
  async thumbnail(size: number) {
    return guard(async () => {
      const m = need();
      poseAt(m, null);
      stage.fit();
      renderer.setPixelRatio(1);
      renderer.setSize(size, size, false);
      stage.render(cameraFor({ name: "iso", az: 35, el: 28, ortho: false }, stage.bounds), "shaded");
      return { png: canvas.toDataURL("image/png").split(",")[1] };
    });
  },

  /** One frame of a clip from one view, for a video. */
  async frame(clip: string, t: number, view: ViewSpec, opts: Look & { width?: number; height?: number }) {
    return guard(async () => {
      const m = need();
      const box = clipBounds(m, clip);
      poseAt(m, clip, t);
      return withLod(m, opts.lod, () =>
        withBones(m, opts.bones, () => {
          const w = opts.width ?? opts.size;
          const h = opts.height ?? opts.size;
          renderer.setPixelRatio(1);
          renderer.setSize(w, h, false);
          stage.fit();
          stage.render(cameraFor(view, box, w / h), opts.mode);
          return { png: canvas.toDataURL("image/png").split(",")[1] };
        }),
      );
    });
  },

  /** Frames of a clip tiled into one picture, each labelled with its time. */
  async sheet(clip: string, count: number, view: ViewSpec, opts: Look) {
    return guard(async () => {
      const m = need();
      const { duration, loop } = needClip(m, clip);
      const box = clipBounds(m, clip);
      // A loop ends where it starts, so its frames stop one step short; a one-shot clip shows its end pose.
      const steps = loop ? count : count - 1;
      const cols = Math.ceil(Math.sqrt(count));
      const rows = Math.ceil(count / cols);
      const out = document.createElement("canvas");
      out.width = cols * opts.size;
      out.height = rows * opts.size;
      const ctx = out.getContext("2d")!;
      ctx.fillStyle = "#1b1c1f";
      ctx.fillRect(0, 0, out.width, out.height);
      renderer.setPixelRatio(1);
      renderer.setSize(opts.size, opts.size, false);
      const times: number[] = [];
      await withLod(m, opts.lod, () =>
        withBones(m, opts.bones, () => {
          for (let i = 0; i < count; i++) {
            const t = count === 1 ? 0 : (duration * i) / steps;
            times.push(t);
            poseAt(m, clip, t);
            stage.fit();
            stage.render(cameraFor(view, box), opts.mode);
            const x = (i % cols) * opts.size;
            const y = Math.floor(i / cols) * opts.size;
            ctx.drawImage(canvas, x, y, opts.size, opts.size);
            ctx.font = "13px ui-monospace, Menlo, Consolas, monospace";
            const text = `${clip} t = ${t.toFixed(2)} s`;
            ctx.fillStyle = "rgba(0,0,0,0.55)";
            ctx.fillRect(x + 6, y + 6, ctx.measureText(text).width + 12, 20);
            ctx.fillStyle = "#f2f2f2";
            ctx.textBaseline = "middle";
            ctx.fillText(text, x + 12, y + 17);
          }
        }),
      );
      poseAt(m, null);
      ctx.strokeStyle = "#000";
      ctx.lineWidth = 2;
      for (let c = 1; c < cols; c++) ctx.strokeRect(c * opts.size, 0, 0, out.height);
      for (let r = 1; r < rows; r++) ctx.strokeRect(0, r * opts.size, out.width, 0);
      return { png: png(out), width: out.width, height: out.height, times };
    });
  },

  /** What WebGL runs on, for tests and diagnostics. */
  gpu() {
    const gl = renderer.getContext();
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  },
};

declare global {
  interface Window {
    skap: typeof api;
    skapReady: boolean;
  }
}

window.skap = api;
window.skapReady = true;
