import * as THREE from "three";
import type { Stage, ViewMode } from "./stage.js";

export interface ViewSpec {
  name: string;
  /** Azimuth in degrees, from +Z (front) toward +X (right). */
  az: number;
  /** Elevation in degrees, up from the ground plane. */
  el: number;
  ortho: boolean;
}

/** Axis views are orthographic, as Blender's numpad views, so proportions can be read off them. */
export const NAMED_VIEWS: Record<string, ViewSpec> = {
  front: { name: "front", az: 0, el: 0, ortho: true },
  back: { name: "back", az: 180, el: 0, ortho: true },
  right: { name: "right", az: 90, el: 0, ortho: true },
  left: { name: "left", az: -90, el: 0, ortho: true },
  top: { name: "top", az: 0, el: 90, ortho: true },
  bottom: { name: "bottom", az: 0, el: -90, ortho: true },
  iso: { name: "iso", az: 35, el: 28, ortho: false },
  "iso-back": { name: "iso-back", az: 215, el: 28, ortho: false },
};

export function direction(az: number, el: number): THREE.Vector3 {
  const a = THREE.MathUtils.degToRad(az);
  const e = THREE.MathUtils.degToRad(el);
  return new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
}

/** A camera that frames `box` from a view, square aspect unless given. */
export function cameraFor(view: ViewSpec, box: THREE.Box3, aspect = 1): THREE.Camera {
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.5);
  const dir = direction(view.az, view.el);
  const up = view.el >= 89.9 ? new THREE.Vector3(0, 0, -1) : view.el <= -89.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
  if (view.ortho) {
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, radius * 0.01, radius * 10);
    cam.up.copy(up);
    cam.position.copy(center).addScaledVector(dir, radius * 4);
    cam.lookAt(center);
    cam.updateMatrixWorld(true);
    // The box's extent as the camera sees it, so a flat view fills the tile.
    const inv = cam.matrixWorldInverse;
    let hx = 0;
    let hy = 0;
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y])
        for (const z of [box.min.z, box.max.z]) {
          const p = new THREE.Vector3(x, y, z).applyMatrix4(inv);
          const c = center.clone().applyMatrix4(inv);
          hx = Math.max(hx, Math.abs(p.x - c.x));
          hy = Math.max(hy, Math.abs(p.y - c.y));
        }
    const half = Math.max(hx / aspect, hy, radius * 0.05) * 1.12;
    cam.left = -half * aspect;
    cam.right = half * aspect;
    cam.top = half;
    cam.bottom = -half;
    cam.updateProjectionMatrix();
    return cam;
  }
  const fov = 35;
  const cam = new THREE.PerspectiveCamera(fov, aspect, radius * 0.01, radius * 20);
  cam.up.copy(up);
  // The distance at which every corner of the box is inside the view, from the corners as this camera sees them.
  cam.position.copy(center).addScaledVector(dir, radius * 4);
  cam.lookAt(center);
  cam.updateMatrixWorld(true);
  const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
  const upv = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
  const tanY = Math.tan(THREE.MathUtils.degToRad(fov / 2));
  const tanX = tanY * aspect;
  let distance = radius * 0.5;
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) {
        const o = new THREE.Vector3(x, y, z).sub(center);
        const along = o.dot(dir);
        distance = Math.max(distance, along + Math.abs(o.dot(right)) / tanX, along + Math.abs(o.dot(upv)) / tanY);
      }
  cam.position.copy(center).addScaledVector(dir, distance * 1.08);
  cam.near = Math.max(distance * 0.01, 1e-4);
  cam.far = distance * 4 + radius * 4;
  cam.lookAt(center);
  cam.updateProjectionMatrix();
  return cam;
}

/** Columns × rows for n tiles, roughly square. */
export function grid(n: number): [number, number] {
  const cols = Math.ceil(Math.sqrt(n));
  return [cols, Math.ceil(n / cols)];
}

function fmt(n: number): string {
  const a = Math.abs(n);
  const s = a >= 100 ? n.toFixed(0) : a >= 10 ? n.toFixed(1) : n.toFixed(2);
  return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s;
}

/** The unit lengths around `largest` metres read best in: m from 1 m, cm from 1 cm, mm below. */
function unitFor(largest: number): [string, number] {
  return largest >= 1 ? ["m", 1] : largest >= 0.01 ? ["cm", 100] : ["mm", 1000];
}

/** A length in metres as text, in the unit that suits it. */
export function lengthText(m: number): string {
  const [u, k] = unitFor(Math.abs(m));
  return `${fmt(m * k)} ${u}`;
}

export function sizeText(box: THREE.Box3): string {
  if (box.isEmpty()) return "empty";
  const s = box.getSize(new THREE.Vector3());
  const [u, k] = unitFor(Math.max(s.x, s.y, s.z));
  return `${fmt(s.x * k)} × ${fmt(s.y * k)} × ${fmt(s.z * k)} ${u}`;
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, bottom = false) {
  ctx.font = "13px ui-monospace, Menlo, Consolas, monospace";
  const w = ctx.measureText(text).width + 12;
  const h = 20;
  const top = bottom ? y - h : y;
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.fillRect(x, top, w, h);
  ctx.fillStyle = "#f2f2f2";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + 6, top + h / 2 + 1);
}

/**
 * Renders the stage from each view into one tiled canvas, each tile labelled with its view, and the model's size and
 * the grid step on the first.
 */
export function renderTiles(stage: Stage, views: ViewSpec[], opts: { size: number; mode: ViewMode; box?: THREE.Box3; caption?: string }): HTMLCanvasElement {
  const { size, mode } = opts;
  const box = opts.box ?? stage.bounds;
  const [cols, rows] = grid(views.length);
  const out = document.createElement("canvas");
  out.width = cols * size;
  out.height = rows * size;
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = "#1b1c1f";
  ctx.fillRect(0, 0, out.width, out.height);
  const r = stage.renderer;
  r.setPixelRatio(1);
  r.setSize(size, size, false);
  views.forEach((v, i) => {
    const cam = cameraFor(v, box);
    // Axis views read as drawings: no ground shadow to mistake for a part.
    stage.render(cam, mode, { ground: !v.ortho });
    const x = (i % cols) * size;
    const y = Math.floor(i / cols) * size;
    ctx.drawImage(r.domElement, x, y, size, size);
    const angle = NAMED_VIEWS[v.name] ? "" : ` az ${v.az}° el ${v.el}°`;
    label(ctx, `${v.name}${angle} · ${v.ortho ? "ortho" : "persp"}${mode === "shaded" ? "" : ` · ${mode}`}`, x + 6, y + 6);
    if (i === 0) label(ctx, `${sizeText(box)} (x × y × z) · grid ${lengthText(stage.gridStep)}`, x + 6, y + size - 6, true);
    if (opts.caption && i === 0) label(ctx, opts.caption, x + 6, y + 30);
  });
  // Tile borders, so the views read as separate.
  ctx.strokeStyle = "#000";
  ctx.lineWidth = 2;
  for (let c = 1; c < cols; c++) ctx.strokeRect(c * size, 0, 0, out.height);
  for (let rr = 1; rr < rows; rr++) ctx.strokeRect(0, rr * size, out.width, 0);
  return out;
}
