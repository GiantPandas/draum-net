import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import type { Engine } from "./engine.js";
import { natives } from "./harness/natives.js";
import * as draum from "./index.js";
import { classFiles, propsNow, serial } from "./inspect.js";
import { MultiMesh3D } from "./multimesh.js";
import { applyProps, builtinProps, fieldsOf, isBuiltin, Node3D, type Vec3 } from "./node.js";
import { withNativeRandom } from "./random.js";

/**
 * Edit mode for the dev page (`window.draum.editor`): the game held, an orbit camera, a grid, the selected node's box
 * and a move/rotate/scale gizmo. The helpers draw in a scene of their own after the game's frame, so the game's tree,
 * its random numbers and its renders are the same with or without them.
 */

export type Tool = "select" | "move" | "rotate" | "scale";

export interface CameraPose {
  position: Vec3;
  target: Vec3;
  /** Vertical, in degrees; kept when not given. */
  fov?: number;
}

/** A node's local transform; rotation in radians. */
export interface Transform {
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
}

export interface Hit {
  id: number;
  /** The instance of a MultiMesh3D, else null. */
  instance: number | null;
  point: unknown;
}

export type EditorEvent =
  /** While the gizmo drags a node. */
  | ({ type: "drag"; id: number } & Transform)
  /** When the gizmo lets go. */
  | { type: "commit"; id: number; before: Transform; after: Transform }
  /** A click in the view (not on the gizmo): what is under it, or null. The dev page decides what to select. */
  | ({ type: "pick" } & (Hit | { id: null; instance: null; point: null }));

export interface ClassInfo {
  name: string;
  kind: "builtin" | "script";
  /** "draum", or the script's file. */
  from: string;
  /** The class it extends. */
  base: string | null;
  /** The name it is exported as, when that is not its class name ("default" for a default export). */
  export?: string;
  /** Its own fields with their defaults: a built-in's props beyond every node's, a script's fields. */
  fields: Record<string, unknown>;
}

const isNodeClass = (v: unknown): v is new () => Node3D => typeof v === "function" && (v === Node3D || v.prototype instanceof Node3D);

/** A game file that holds scripts: scripts/** and any other .js that is not the game, a scene, an asset, a shader or a playtest. */
export function isScriptFile(path: string): boolean {
  if (!/\.m?js$/.test(path) || path === "game.js" || path.startsWith("playtests/")) return false;
  return !/\.(scene|asset|shader|test)\.m?js$/.test(path);
}

/**
 * The node under a point of the view (0–1, from the top left), nearest first. A MultiMesh3D gives the instance hit.
 * Otherwise the first node up from the hit that is named, or with `anyNode` (edit mode) any node a scene made.
 */
export function pickNode(engine: Engine, x: number, y: number, anyNode: boolean): Hit | null {
  const t = engine.tree;
  if (!t) return null;
  // the camera the frame draws from (a raw one too), at the aspect it draws at
  const cam = engine.viewCamera(t);
  const ray = new THREE.Raycaster();
  engine.atViewAspect(cam, () => ray.setFromCamera(new THREE.Vector2(x * 2 - 1, -(y * 2 - 1)), cam));
  for (const h of ray.intersectObject(t.root, true)) {
    for (let o: THREE.Object3D | null = h.object; o; o = o.parent) {
      if (o instanceof MultiMesh3D) return { id: o.id, instance: (h as THREE.Intersection & { instanceId?: number }).instanceId ?? null, point: serial(h.point) };
      if (o instanceof Node3D && o !== t.root && (anyNode ? o._sites.length > 0 : !!o.name)) return { id: o.id, instance: null, point: serial(h.point) };
    }
  }
  return null;
}

const transformOf = (n: THREE.Object3D): Transform => ({
  position: n.position.toArray() as Vec3,
  rotation: [n.rotation.x, n.rotation.y, n.rotation.z],
  scale: n.scale.toArray() as Vec3,
});

/** The grid on the ground (1 m and 10 m lines) and the X (red), Y (green) and Z (blue) axes through the origin. */
function makeGrid(): THREE.Group {
  const g = new THREE.Group();
  g.name = "editor-grid";
  const fade = (grid: THREE.GridHelper, opacity: number) => {
    const m = grid.material as THREE.LineBasicMaterial;
    Object.assign(m, { transparent: true, opacity, depthWrite: false, toneMapped: false });
    return grid;
  };
  g.add(fade(new THREE.GridHelper(200, 200, "#c8ced8", "#c8ced8"), 0.22), fade(new THREE.GridHelper(200, 20, "#dde2ea", "#dde2ea"), 0.5));
  const axis = (a: Vec3, b: Vec3, color: string) => {
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...a), new THREE.Vector3(...b)]);
    return new THREE.Line(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false }));
  };
  // the axes a hair above the grid's centre lines
  g.add(axis([-100, 0.002, 0], [100, 0.002, 0], "#e5484d"), axis([0, 0.002, -100], [0, 0.002, 100], "#3e8bff"), axis([0, -100, 0], [0, 100, 0], "#46c35a"));
  // a few millimetres up, so ground whose top is at y = 0 does not hide the lines
  g.position.y = 0.005;
  return g;
}

/** Hooks into the page's own free camera (Play mode), which edit mode switches off while it runs. */
export interface EditorHost {
  suspendFree(on: boolean): void;
}

export function makeEditor(engine: Engine, host: EditorHost) {
  let enabled = false;
  let selected: Node3D | null = null;
  let tool: Tool = "select";
  let before: Transform | null = null;
  let restore: { hold: boolean; camera: THREE.Camera | null; hud: string } | null = null;
  const listeners = new Set<(e: EditorEvent) => void>();
  let scanning: Promise<ClassInfo[]> | null = null;
  let scanned: { info: ClassInfo; cls: new () => Node3D }[] = [];

  // Everything three makes gets a random uuid: made with the browser's numbers, not the game's.
  const { cam, orbit, gizmo, overlay, box, boxHelper } = withNativeRandom(() => {
    const cam = new THREE.PerspectiveCamera(60, engine.header.view[0] / engine.header.view[1], 0.05, 4000);
    cam.name = "editor-camera";
    const orbit = new OrbitControls(cam, engine.stage);
    orbit.enabled = false;
    const gizmo = new TransformControls(cam, engine.stage);
    gizmo.enabled = false;
    const overlay = new THREE.Scene();
    overlay.name = "editor-overlay";
    const box = new THREE.Box3();
    const boxHelper = new THREE.Box3Helper(box, new THREE.Color("#ffa53d"));
    Object.assign(boxHelper.material, { depthTest: false, transparent: true, opacity: 0.9, toneMapped: false });
    boxHelper.renderOrder = 998;
    boxHelper.visible = false;
    overlay.add(makeGrid(), boxHelper, gizmo.getHelper());
    return { cam, orbit, gizmo, overlay, box, boxHelper };
  });

  const emit = (e: EditorEvent) => {
    for (const fn of [...listeners]) fn(e);
  };
  const find = (id: number): Node3D | null => {
    const n = engine.tree?.root.getObjectById(id);
    return n instanceof Node3D ? n : null;
  };
  const attach = () => {
    if (enabled && selected && tool !== "select") gizmo.attach(selected);
    else gizmo.detach();
  };
  /** After moving the camera: turn it to the target and update its matrices now, so a pick right after sees the new view. */
  const aimed = () => {
    orbit.update();
    cam.updateMatrixWorld();
  };

  gizmo.addEventListener("dragging-changed", (e) => { // native-ok: three's EventDispatcher
    orbit.enabled = enabled && !e.value;
  });
  gizmo.addEventListener("mouseDown", () => { // native-ok: three's EventDispatcher
    if (selected) before = transformOf(selected);
  });
  gizmo.addEventListener("objectChange", () => { // native-ok: three's EventDispatcher
    if (selected && gizmo.dragging) emit({ type: "drag", id: selected.id, ...transformOf(selected) });
  });
  gizmo.addEventListener("mouseUp", () => { // native-ok: three's EventDispatcher
    if (selected && before) emit({ type: "commit", id: selected.id, before, after: transformOf(selected) });
    before = null;
  });

  // A click (no drag, not on the gizmo) in the view reports what is under it.
  let down: { x: number; y: number; gizmo: boolean } | null = null;
  natives.listen(engine.stage, "pointerdown", (ev) => {
    const e = ev as PointerEvent;
    down = enabled && e.button === 0 ? { x: e.clientX, y: e.clientY, gizmo: gizmo.dragging } : null;
  });
  natives.listen(engine.stage, "pointerup", (ev) => {
    const e = ev as PointerEvent;
    const d = down;
    down = null;
    if (!enabled || !d || d.gizmo || e.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
    const r = engine.stage.getBoundingClientRect();
    const hit = pickNode(engine, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, true);
    emit({ type: "pick", ...(hit ?? { id: null, instance: null, point: null }) });
  });

  // Keys and mouse buttons pressed while editing must not reach the game's input (they would count on its next tick).
  const swallow = (e: Event) => e.stopPropagation();
  let unswallow: (() => void)[] = [];

  const poseFromView = (): CameraPose => {
    const t = engine.tree;
    if (!t) return { position: [0, 6, 12], target: [0, 0, 0], fov: 60 };
    // the camera the frame draws from: an override, the game's (a raw one too), or the default one
    const base = engine.viewCamera(t);
    base.updateWorldMatrix(true, false);
    const p = new THREE.Vector3().setFromMatrixPosition(base.matrixWorld);
    const target = p.clone().add(new THREE.Vector3(0, 0, -10).transformDirection(base.matrixWorld));
    return { position: p.toArray() as Vec3, target: target.toArray() as Vec3, fov: (base as THREE.PerspectiveCamera).fov ?? 60 };
  };

  const editor = {
    get enabled() {
      return enabled;
    },
    /**
     * Edit mode on: holds the game, renders through an orbit camera (at `pose`, or where the view is now), shows the
     * grid, the selection's box and the gizmo, hides the HUD. Off: the hold, the camera and the HUD as they were.
     */
    enable(on = true, pose?: CameraPose | null) {
      if (!on) return editor.disable();
      if (!enabled) {
        restore = { hold: engine.hold, camera: engine.overrideCamera, hud: engine.ui.root.style.visibility };
        const start = pose ?? poseFromView();
        enabled = true;
        engine.hold = true;
        host.suspendFree(true);
        engine.ui.root.style.visibility = "hidden";
        unswallow = [natives.listen(window, "keydown", swallow, { capture: true }), natives.listen(window, "mousedown", swallow, { capture: true })];
        engine.overrideCamera = cam;
        orbit.enabled = true;
        gizmo.enabled = true;
        editor.setCameraPose(start);
        attach();
      } else if (pose) editor.setCameraPose(pose);
    },
    disable() {
      if (!enabled) return;
      enabled = false;
      orbit.enabled = false;
      gizmo.enabled = false;
      attach();
      for (const off of unswallow) off();
      unswallow = [];
      if (restore) {
        engine.hold = restore.hold;
        engine.overrideCamera = restore.camera;
        engine.ui.root.style.visibility = restore.hud;
      }
      host.suspendFree(false);
      restore = null;
    },
    /** Selects a node by id (null for none). False when the tree has no such node. */
    select(id: number | null): boolean {
      selected = id === null ? null : find(id);
      attach();
      return id === null || !!selected;
    },
    selected(): number | null {
      return selected?.id ?? null;
    },
    setTool(t: Tool) {
      tool = t;
      if (t !== "select") gizmo.setMode(t === "move" ? "translate" : t);
      attach();
    },
    setSpace(space: "local" | "world") {
      gizmo.setSpace(space);
    },
    /** Snap steps: move in metres, rotate in radians, scale in units; null (or a missing key) for none. */
    setSnap(snap: { move?: number | null; rotate?: number | null; scale?: number | null } | null) {
      gizmo.setTranslationSnap(snap?.move ?? null);
      gizmo.setRotationSnap(snap?.rotate ?? null);
      gizmo.setScaleSnap(snap?.scale ?? null);
    },
    /** Points the camera at a node and backs off until it fits the view. */
    focus(id: number): boolean {
      const n = find(id);
      if (!n) return false;
      const b = new THREE.Box3().setFromObject(n);
      if (b.isEmpty()) b.setFromCenterAndSize(n.globalPosition, new THREE.Vector3(1, 1, 1));
      const s = b.getBoundingSphere(new THREE.Sphere());
      const dir = cam.position.clone().sub(orbit.target);
      if (dir.lengthSq() < 1e-8) dir.set(0, 0.5, 1);
      const dist = Math.max(s.radius, 0.5) / Math.sin(THREE.MathUtils.degToRad(cam.fov) / 2);
      orbit.target.copy(s.center);
      cam.position.copy(s.center).addScaledVector(dir.normalize(), dist);
      aimed();
      return true;
    },
    cameraPose(): CameraPose {
      return { position: cam.position.toArray() as Vec3, target: orbit.target.toArray() as Vec3, fov: cam.fov };
    },
    setCameraPose(pose: CameraPose) {
      cam.position.set(...pose.position);
      orbit.target.set(...pose.target);
      if (pose.fov) {
        cam.fov = pose.fov;
        cam.updateProjectionMatrix();
      }
      aimed();
    },
    /** Moves, turns or scales a node now (local space, rotation in radians): the gizmo's live preview, from the dev page. */
    setTransform(id: number, t: Partial<Transform>): boolean {
      const n = find(id);
      if (!n) return false;
      applyProps(n, { position: t.position, rotation: t.rotation, scale: t.scale });
      return true;
    },
    /** Listens to the editor's events (drag, commit, pick). Returns a function that stops. */
    on(fn: (e: EditorEvent) => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** The node under a point of the view (0–1 from the top left): any node a scene made, not only named ones. */
    pick(x: number, y: number): Hit | null {
      return pickNode(engine, x, y, true);
    },
    /**
     * The node classes a scene can use: draum's built-ins and every class extending Node3D that the game's script
     * files export (each one is imported once; the dev page loads the list before the game starts).
     */
    classes(): Promise<ClassInfo[]> {
      scanning ??= scan();
      return scanning;
    },
    /** The props of a type with their defaults: every node's, its built-in type's, its script's fields. Null for an unknown name. */
    propsOf(name: string): Record<string, unknown> | null {
      const cls = classNamed(name);
      return cls ? propsNow(withNativeRandom(() => new cls())) : null;
    },
    /** @internal after the game's frame: draws the helpers over it with the same camera, keeping the frame's render counts. */
    _drawOverlay() {
      const r = engine.renderer;
      if (!enabled || !r) return;
      if (selected && !selected.isInsideTree()) editor.select(null);
      if (selected) {
        box.setFromObject(selected);
        if (box.isEmpty()) box.setFromCenterAndSize(selected.globalPosition, new THREE.Vector3(0.25, 0.25, 0.25));
      }
      boxHelper.visible = !!selected;
      const counts = { ...r.info.render };
      const autoClear = r.autoClear;
      r.autoClear = false;
      // what three makes on a first render (render targets, textures) gets a uuid too
      withNativeRandom(() => r.render(overlay, cam));
      r.autoClear = autoClear;
      Object.assign(r.info.render, counts);
    },
  };

  function classNamed(name: string): (new () => Node3D) | null {
    for (const v of Object.values(draum)) if (isNodeClass(v) && isBuiltin(v) && v.name === name) return v;
    for (const s of scanned) if (s.info.name === name || s.info.export === name) return s.cls;
    let found: (new () => Node3D) | null = null;
    engine.tree?.root.traverse((o) => {
      if (!found && o instanceof Node3D && o.constructor.name === name) found = o.constructor as new () => Node3D;
    });
    return found;
  }

  function info(cls: new () => Node3D, kind: ClassInfo["kind"], from: string): ClassInfo {
    let fields: Record<string, unknown> = {};
    try {
      const n = withNativeRandom(() => new cls());
      const rec = n as unknown as Record<string, unknown>;
      const keys = kind === "builtin" ? (cls === Node3D ? [] : builtinProps(cls)) : fieldsOf(n);
      fields = Object.fromEntries(keys.map((k) => [k, serial(rec[k])]).filter(([, v]) => v !== undefined));
    } catch (e) {
      console.warn(`${cls.name}: a new instance threw, so its fields are not listed: ${(e as Error).message}`);
    }
    return { name: cls.name, kind, from, base: (Object.getPrototypeOf(cls) as Function | null)?.name || null, fields };
  }

  async function scan(): Promise<ClassInfo[]> {
    const out: ClassInfo[] = [];
    const seen = new Set<Function>();
    for (const v of Object.values(draum)) {
      if (!isNodeClass(v) || !isBuiltin(v) || seen.has(v)) continue;
      seen.add(v);
      out.push(info(v, "builtin", "draum"));
    }
    const found: { info: ClassInfo; cls: new () => Node3D }[] = [];
    for (const file of engine.source.files.filter(isScriptFile)) {
      let mod: Record<string, unknown>;
      try {
        mod = await engine.source.import(file);
      } catch (e) {
        console.warn(`${file} did not load, so its classes are not listed: ${(e as Error).message}`);
        continue;
      }
      for (const [name, v] of Object.entries(mod)) {
        if (!isNodeClass(v) || isBuiltin(v) || seen.has(v)) continue;
        seen.add(v);
        classFiles.set(v, file);
        const c = info(v, "script", file);
        if (name !== v.name) c.export = name;
        found.push({ info: c, cls: v });
        out.push(c);
      }
    }
    scanned = found;
    return out;
  }

  return editor;
}

export type Editor = ReturnType<typeof makeEditor>;
