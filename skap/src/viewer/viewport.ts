import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from "three-mesh-bvh";
import { applyLod } from "../page/lod.js";
import { locate, type Model, type ModelError } from "../page/model.js";
import { boundsOf, Stage, type Preset, type ViewMode } from "../page/stage.js";
import { cameraFor, lengthText, NAMED_VIEWS, sizeText } from "../page/views.js";

// Fast picking on heavy meshes.
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

export interface Hit {
  point: THREE.Vector3;
  /** The part to name: the hit object, or its nearest named ancestor. */
  part: THREE.Object3D;
}

export interface Pin {
  id: number;
  point: [number, number, number];
  done: boolean;
}

export type Tool = "select" | "note" | "measure";

const ACCENT = 0xf0a03c;

/**
 * The viewer's 3D view: the shared Stage drawn on the page's canvas, orbit controls, picking, the selection outline,
 * note pins and a measuring line. It renders only when something changed, or every frame while an animation plays.
 */
export class Viewport {
  readonly renderer: THREE.WebGLRenderer;
  readonly stage: Stage;
  readonly camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1000);
  readonly controls: OrbitControls;
  model: Model | null = null;
  mode: ViewMode = "shaded";
  private dirty = true;
  private selection: THREE.Object3D | null = null;
  private selectionHelpers = new THREE.Group();
  private measureGroup = new THREE.Group();
  private measurePoints: THREE.Vector3[] = [];
  private pins: Pin[] = [];
  private pinEls = new Map<number, HTMLElement>();
  private raycaster = new THREE.Raycaster();
  /** Fat lines (WebGL's own are one device pixel, which vanishes on a hi-DPI screen) need the canvas size. */
  private lineMats = new Set<LineMaterial>();
  private resizeObserver: ResizeObserver;
  private frameHandle = 0;
  playing = false;
  time = 0;
  /** The clip shown, or null for the rest pose. */
  clip: string | null = null;
  private lastTick = 0;
  private bones: THREE.SkeletonHelper[] = [];
  private showBones = false;
  private lod = 0;
  private lodRestore: (() => void) | null = null;
  onTime: ((t: number) => void) | null = null;
  /** A clip that threw while posing. */
  onError: ((e: ModelError) => void) | null = null;
  onMeasure: ((text: string | null) => void) | null = null;
  onPin: ((id: number) => void) | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private pinLayer: HTMLElement,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.stage = new Stage(this.renderer);
    this.stage.overlay.add(this.selectionHelpers, this.measureGroup);
    this.camera.position.set(2, 1.6, 2.6);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.addEventListener("change", () => this.invalidate());
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement ?? canvas);
    this.resize();
    const loop = (now: number) => {
      this.frameHandle = requestAnimationFrame(loop);
      const clip = this.currentClip();
      if (this.playing && clip) {
        const dt = this.lastTick ? (now - this.lastTick) / 1000 : 0;
        this.setTime((this.time + dt) % clip.duration);
      }
      this.lastTick = now;
      const moved = this.controls.update();
      if (moved || this.dirty) this.draw();
    };
    this.frameHandle = requestAnimationFrame(loop);
  }

  dispose() {
    cancelAnimationFrame(this.frameHandle);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
  }

  invalidate() {
    this.dirty = true;
  }

  private resize() {
    const el = this.canvas.parentElement ?? this.canvas;
    const w = Math.max(el.clientWidth, 1);
    const h = Math.max(el.clientHeight, 1);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    for (const m of this.lineMats) m.resolution.set(w, h);
    this.invalidate();
  }

  private fatLines(positions: ArrayLike<number>, opts: { width: number; depthTest?: boolean; opacity?: number }): LineSegments2 {
    const el = this.canvas.parentElement ?? this.canvas;
    const mat = new LineMaterial({ color: ACCENT, linewidth: opts.width, depthTest: opts.depthTest ?? true, transparent: (opts.opacity ?? 1) < 1, opacity: opts.opacity ?? 1 });
    mat.resolution.set(el.clientWidth, el.clientHeight);
    this.lineMats.add(mat);
    mat.addEventListener("dispose", () => this.lineMats.delete(mat));
    const g = new LineSegmentsGeometry().setPositions(Array.from(positions));
    return new LineSegments2(g, mat);
  }

  private draw() {
    this.dirty = false;
    this.stage.render(this.camera, this.mode);
    this.placePins();
  }

  /** Shows a newly built model; the camera frames it when asked (a new model), else stays where it is (a reload). */
  setModel(model: Model, frame: boolean) {
    const selected = this.selection?.name || null;
    this.model = model;
    model.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry?.attributes?.position) return;
      const g = mesh.geometry;
      if ((g.index ? g.index.count : g.attributes.position.count) > 6000) g.computeBoundsTree();
    });
    this.lodRestore = null;
    if (this.clip && !model.clips.some((c) => c.name === this.clip)) this.clip = model.clips[0]?.name ?? null;
    this.poseNow();
    this.stage.setModel(model.root);
    this.refreshBones();
    if (this.lod) void this.setLod(this.lod);
    if (frame) this.frame(null, "iso");
    this.select(selected ? model.root.getObjectByName(selected) ?? null : null);
    this.invalidate();
  }

  setMode(mode: ViewMode) {
    this.mode = mode;
    this.invalidate();
  }
  setPreset(p: Preset) {
    this.stage.setPreset(p);
    this.invalidate();
  }
  setExposure(v: number) {
    this.stage.exposure = v;
    this.invalidate();
  }
  setGrid(on: boolean) {
    this.stage.setGrid(on);
    this.invalidate();
  }

  private currentClip() {
    return this.model && this.clip ? this.model.clips.find((c) => c.name === this.clip) ?? null : null;
  }

  private poseNow() {
    if (!this.model) return;
    const clip = this.currentClip();
    try {
      this.model.pose(clip ? clip.name : null, clip ? Math.min(this.time, clip.duration) : 0);
    } catch (e) {
      this.playing = false;
      this.onError?.(locate(e));
    }
  }

  /** Shows a clip (from its start), or the rest pose with null. */
  setClip(name: string | null) {
    this.clip = name;
    this.setTime(0);
  }

  setTime(t: number) {
    this.time = t;
    this.poseNow();
    this.stage.fit();
    if (this.selection) this.outline(this.selection);
    this.onTime?.(t);
    this.invalidate();
  }

  /** The skeletons drawn over the model. */
  setBones(on: boolean) {
    this.showBones = on;
    this.refreshBones();
    this.invalidate();
  }

  private refreshBones() {
    for (const h of this.bones) {
      h.removeFromParent();
      h.dispose();
    }
    this.bones = [];
    if (!this.showBones || !this.model) return;
    const roots = new Set<THREE.Object3D>();
    this.model.root.traverse((o) => {
      const sm = o as THREE.SkinnedMesh;
      if (sm.isSkinnedMesh && sm.skeleton.bones[0]) roots.add(sm.skeleton.bones[0]);
    });
    for (const r of roots) {
      const h = new THREE.SkeletonHelper(r);
      (h.material as THREE.LineBasicMaterial).depthTest = false;
      this.stage.overlay.add(h);
      this.bones.push(h);
    }
  }

  /** Shows LOD n of the header's lods (0: the model itself); answers its triangle count. */
  async setLod(level: number): Promise<number | null> {
    this.lodRestore?.();
    this.lodRestore = null;
    this.lod = level;
    const ratio = level ? this.model?.header.lods[level - 1] : undefined;
    if (!this.model || ratio === undefined) {
      this.invalidate();
      return null;
    }
    const lod = await applyLod(this.model.root, ratio);
    this.lodRestore = lod.restore;
    this.invalidate();
    return lod.triangles;
  }

  /** Moves the camera to frame an object (or the whole model) from a named view, or from where it looks now. */
  frame(target: THREE.Object3D | null, view?: string) {
    const box = target ? boundsOf(target) : this.stage.bounds.clone();
    if (box.isEmpty()) return;
    const spec = view ? NAMED_VIEWS[view] : null;
    const dir = spec ? null : this.camera.position.clone().sub(this.controls.target).normalize();
    const fit = cameraFor(spec ? { ...spec, ortho: false } : { name: "now", az: 0, el: 0, ortho: false }, box, this.camera.aspect) as THREE.PerspectiveCamera;
    const center = box.getCenter(new THREE.Vector3());
    const distance = fit.position.distanceTo(center);
    const d = dir ?? fit.position.clone().sub(center).normalize();
    if (!spec && dir && Math.abs(dir.y) > 0.999) d.set(0.001, Math.sign(dir.y), 0.001).normalize();
    if (spec) this.camera.up.set(0, 1, 0);
    this.camera.position.copy(center).addScaledVector(d, distance);
    this.camera.near = Math.max(distance / 1000, 1e-4);
    this.camera.far = distance * 100;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(center);
    this.controls.update();
    this.invalidate();
  }

  /** The part under a point of the canvas, if any. */
  pick(clientX: number, clientY: number): Hit | null {
    if (!this.model) return null;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    this.raycaster.firstHitOnly = true;
    const hits = this.raycaster.intersectObject(this.model.root, true).filter((h) => h.object.visible && (h.object as THREE.Mesh).isMesh);
    if (!hits.length) return null;
    let part: THREE.Object3D = hits[0].object;
    for (let o: THREE.Object3D | null = part; o && o !== this.model.root.parent; o = o.parent) {
      if (o.name) {
        part = o;
        break;
      }
    }
    return { point: hits[0].point.clone(), part };
  }

  select(o: THREE.Object3D | null) {
    this.selection = o;
    this.outline(o);
    this.invalidate();
  }

  get selected() {
    return this.selection;
  }

  private outline(o: THREE.Object3D | null) {
    for (const c of [...this.selectionHelpers.children]) {
      c.removeFromParent();
      const l = c as THREE.LineSegments;
      l.geometry?.dispose();
      (l.material as THREE.Material)?.dispose();
    }
    if (!o) return;
    const box = new THREE.Box3Helper(boundsOf(o), ACCENT);
    (box.material as THREE.LineBasicMaterial).transparent = true;
    (box.material as THREE.LineBasicMaterial).opacity = 0.35;
    this.selectionHelpers.add(box);
    o.updateMatrixWorld(true);
    o.traverseVisible((m) => {
      const mesh = m as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry?.attributes?.position) return;
      const edges = new THREE.EdgesGeometry(mesh.geometry, 25);
      edges.applyMatrix4(mesh.matrixWorld);
      // Visible edges bold; hidden ones faint, so the whole part reads even where it is behind another.
      this.selectionHelpers.add(this.fatLines(edges.attributes.position.array, { width: 2.5 }));
      const hidden = this.fatLines(edges.attributes.position.array, { width: 1, depthTest: false, opacity: 0.25 });
      hidden.renderOrder = -1;
      this.selectionHelpers.add(hidden);
      edges.dispose();
    });
  }

  /** Measuring: each call adds a point; the second shows the distance, a third starts again. */
  measure(point: THREE.Vector3 | null) {
    for (const c of [...this.measureGroup.children]) {
      c.removeFromParent();
      (c as THREE.Mesh).geometry?.dispose();
      ((c as THREE.Mesh).material as THREE.Material)?.dispose();
    }
    if (!point || this.measurePoints.length >= 2) this.measurePoints = [];
    if (point) this.measurePoints.push(point);
    const size = this.stage.bounds.getSize(new THREE.Vector3()).length() || 100;
    for (const p of this.measurePoints) {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(size * 0.006, 12, 8), new THREE.MeshBasicMaterial({ color: ACCENT, depthTest: false }));
      dot.position.copy(p);
      dot.renderOrder = 10;
      this.measureGroup.add(dot);
    }
    let text: string | null = null;
    if (this.measurePoints.length === 2) {
      const [a, b] = this.measurePoints;
      const line = this.fatLines([...a.toArray(), ...b.toArray()], { width: 3, depthTest: false });
      line.renderOrder = 10;
      this.measureGroup.add(line);
      const d = b.clone().sub(a);
      text = `${lengthText(d.length())}  (Δx ${lengthText(d.x)}, Δy ${lengthText(d.y)}, Δz ${lengthText(d.z)})`;
    } else if (this.measurePoints.length === 1) text = "pick a second point";
    this.onMeasure?.(text);
    this.invalidate();
  }

  setPins(pins: Pin[]) {
    this.pins = pins;
    for (const [id, el] of this.pinEls) {
      if (!pins.some((p) => p.id === id)) {
        el.remove();
        this.pinEls.delete(id);
      }
    }
    for (const p of pins) {
      let el = this.pinEls.get(p.id);
      if (!el) {
        el = document.createElement("button");
        el.className = "pin";
        el.textContent = String(p.id);
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          this.onPin?.(p.id);
        });
        this.pinLayer.appendChild(el);
        this.pinEls.set(p.id, el);
      }
      el.classList.toggle("done", p.done);
    }
    this.invalidate();
  }

  private placePins() {
    const rect = this.canvas.getBoundingClientRect();
    for (const p of this.pins) {
      const el = this.pinEls.get(p.id);
      if (!el) continue;
      const v = new THREE.Vector3(...p.point).project(this.camera);
      const behind = v.z > 1;
      el.style.display = behind ? "none" : "";
      el.style.transform = `translate(${((v.x + 1) / 2) * rect.width}px, ${((1 - v.y) / 2) * rect.height}px)`;
    }
  }

  cameraState() {
    return { position: this.camera.position.toArray() as [number, number, number], target: this.controls.target.toArray() as [number, number, number] };
  }

  setCameraState(s: { position: [number, number, number]; target: [number, number, number] }) {
    this.camera.position.set(...s.position);
    this.controls.target.set(...s.target);
    this.controls.update();
    this.invalidate();
  }

  /** A PNG of the current view (at most 1280 px wide) with a marker at a point, for a note. Base64, no prefix. */
  screenshot(mark?: THREE.Vector3): string {
    this.stage.render(this.camera, this.mode);
    const src = this.renderer.domElement;
    const scale = Math.min(1, 1280 / src.width);
    const c = document.createElement("canvas");
    c.width = Math.round(src.width * scale);
    c.height = Math.round(src.height * scale);
    const ctx = c.getContext("2d")!;
    ctx.drawImage(src, 0, 0, c.width, c.height);
    if (mark) {
      const v = mark.clone().project(this.camera);
      const x = ((v.x + 1) / 2) * c.width;
      const y = ((1 - v.y) / 2) * c.height;
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#ff3b30";
      ctx.beginPath();
      ctx.arc(x, y, 14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x - 24, y);
      ctx.lineTo(x - 8, y);
      ctx.moveTo(x + 8, y);
      ctx.lineTo(x + 24, y);
      ctx.moveTo(x, y - 24);
      ctx.lineTo(x, y - 8);
      ctx.moveTo(x, y + 8);
      ctx.lineTo(x, y + 24);
      ctx.stroke();
    }
    ctx.font = "13px ui-monospace, Menlo, monospace";
    const label = `${sizeText(this.stage.bounds)} · grid ${lengthText(this.stage.gridStep)}`;
    ctx.fillStyle = "rgba(0,0,0,.55)";
    ctx.fillRect(6, c.height - 26, ctx.measureText(label).width + 12, 20);
    ctx.fillStyle = "#f2f2f2";
    ctx.textBaseline = "middle";
    ctx.fillText(label, 12, c.height - 15);
    this.invalidate();
    return c.toDataURL("image/png").split(",")[1];
  }
}
