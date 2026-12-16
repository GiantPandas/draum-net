import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { DEFAULT_COLOR, DEFAULT_ROUGHNESS, isLiteral, materialFromLiteral, meshFromLiteral, type MaterialLiteral, type MeshLiteral } from "./literals.js";
import { asVec3, builtin, Node3D, vec3, type Props, type VectorLike } from "./node.js";
import { isPart, markPart } from "./parts.js";
import { declareShader, shaderParams, shaderPath } from "./shaders.js";
import type { SceneTree } from "./tree.js";

type MaterialValue = THREE.Material | THREE.Material[] | MaterialLiteral | MaterialLiteral[] | null;

/** `value` as a geometry: a three.js geometry, a mesh literal, or null. */
function toGeometry(value: unknown, where: string): THREE.BufferGeometry | null {
  if (value === null || value === undefined) return null;
  if ((value as THREE.BufferGeometry).isBufferGeometry) return value as THREE.BufferGeometry;
  if (isLiteral(value)) return meshFromLiteral(value, `${where}.mesh`);
  throw new Error(`${where}.mesh must be { shape: 'box', size: [1, 1, 1] } (or sphere, plane, cylinder, capsule, cone, torus) or a three.js geometry, got ${describe(value)}`);
}

/** `value` as a material: a three.js material, a material literal, a list of either (one per geometry group), or null. */
function toMaterial(value: unknown, where: string): THREE.Material | THREE.Material[] | null {
  if (value === null || value === undefined) return null;
  const one = (v: unknown, what: string): THREE.Material => {
    if ((v as THREE.Material).isMaterial) return v as THREE.Material;
    if (isLiteral(v)) return materialFromLiteral(v, what);
    throw new Error(`${what} must be { color: '#c0a060', roughness: 0.5, … } or a three.js material, got ${describe(v)}`);
  };
  if (Array.isArray(value)) return value.map((v, i) => one(v, `${where}.material[${i}]`));
  return one(value, `${where}.material`);
}

function describe(v: unknown): string {
  if (v === null || v === undefined) return String(v);
  if (typeof v === "object") return (v as object).constructor?.name ?? "an object";
  return typeof v === "string" ? JSON.stringify(v) : `${typeof v} ${String(v)}`;
}

/** The keys below are own, enumerable accessors (they list and inspect like the fields of other nodes). */
const MESH_KEYS = ["mesh", "material", "shadows", "shader", "params"] as const;

/**
 * Draws a geometry with a material. Both can be written as data: `node(MeshInstance3D, { mesh: { shape: 'box', size:
 * [4, 0.5, 2] }, material: { color: '#c0a060', roughness: 0.4 } })`, or be three.js objects. Equal literals share one
 * geometry and one material: to change one node's colour alone, give it its own copy first
 * (`this.material = this.material.clone()`). Assigning `mesh`, `material` or `shadows` at any time redraws it.
 *
 * `shader: 'shaders/water.shader.js'` draws it with a shader asset instead (built on `material` as its base, with
 * `params` over the shader's defaults); assigning `shader` or `params` rebuilds it. `object.material` is the material
 * drawn, shared by the nodes with the same shader, params and base.
 */
export class MeshInstance3D extends Node3D {
  /** The three.js Mesh it draws with (made when the node enters the tree). */
  object: THREE.Mesh | null = null;
  private _mesh: THREE.BufferGeometry | null = null;
  private _material: THREE.Material | THREE.Material[] | null = null;
  private _shadows = true;
  private _shader: string | null = null;
  private _params: Record<string, unknown> = {};
  /** The default material of a node given none: its own, made when it is first drawn. */
  private _default: THREE.MeshStandardMaterial | null = null;

  constructor() {
    super();
    this.type = "MeshInstance3D";
    for (const k of MESH_KEYS) ownAccessor(this, k);
  }

  /** Checks literal meshes and materials when the scene is written, and loads the textures and the shader they name with the game. */
  static declare(props: Props) {
    toGeometry(props.mesh, this.name);
    toMaterial(props.material, this.name);
    declareShader(shaderPath(props.shader, `${this.name}.shader`));
    shaderParams(props.params, `${this.name}.params`);
  }

  /** The geometry (a mesh literal becomes one). Takes `{ shape, size, radius, height, tube, segments }` or a three.js geometry. */
  get mesh(): THREE.BufferGeometry | null {
    return this._mesh;
  }
  set mesh(value: THREE.BufferGeometry | MeshLiteral | null) {
    const g = toGeometry(value, this.where());
    if (this.object) {
      if (!g) throw new Error(`${this.where()}.mesh cannot be null once it is in the tree (hide it with visible = false)`);
      this.object.geometry = g;
    }
    this._mesh = g;
  }

  /**
   * The material (a material literal becomes a shared MeshStandardMaterial). A node given none reads its own default
   * grey material once it is drawn (it entered the tree), the one it draws with, so `material.color.set('red')` changes
   * that node only. Before that, and with a shader and no material, it reads null.
   */
  get material(): THREE.Material | THREE.Material[] | null {
    return this._material ?? (this._shader ? null : this._default);
  }
  set material(value: MaterialValue) {
    const m = toMaterial(value, this.where());
    this._material = m;
    this.redraw();
  }

  /** A shader asset to draw with ('shaders/water.shader.js'), or null for the material as it is. */
  get shader(): string | null {
    return this._shader;
  }
  set shader(value: string | null) {
    this._shader = shaderPath(value, `${this.where()}.shader`);
    this.redraw();
  }

  /** The shader's params, over its defaults and its params.json. Assign a new object to change them. */
  get params(): Record<string, unknown> {
    return this._params;
  }
  set params(value: Record<string, unknown>) {
    this._params = shaderParams(value, `${this.where()}.params`);
    if (this._shader) this.redraw();
  }

  /** Draws with the material (or shader) now; a node out of the tree builds its shader when it enters again. */
  private redraw() {
    if (this.object && (this.tree || !this._shader)) this.object.material = this.drawn();
  }

  /** The material to draw: the shader built on the material (on each of a list), or the material itself. */
  private drawn(): THREE.Material | THREE.Material[] {
    const path = this._shader;
    if (!path) return this._material ?? this.ownDefault();
    const lib = this.tree!.host.shaders;
    const shaded = (base: THREE.Material | null) => lib.material(path, this._params, base, this);
    return Array.isArray(this._material) ? this._material.map(shaded) : shaded(this._material);
  }

  /** This node's own default grey material: each MeshInstance3D without a material has its own, so changing one's colour changes only that one. */
  private ownDefault(): THREE.MeshStandardMaterial {
    return (this._default ??= new THREE.MeshStandardMaterial({ color: DEFAULT_COLOR, roughness: DEFAULT_ROUGHNESS }));
  }

  /** @internal for the dev page: a shader file changed */
  _usesShader(path: string) {
    return this._shader === path;
  }
  /** @internal builds the shader again */
  _applyShaders() {
    this.redraw();
  }

  /** Casts and receives shadows. */
  get shadows(): boolean {
    return this._shadows;
  }
  set shadows(value: boolean) {
    this._shadows = !!value;
    if (this.object) {
      this.object.castShadow = this._shadows;
      this.object.receiveShadow = this._shadows;
    }
  }

  private where() {
    return `${this._at ? this._at + ": " : ""}${this.constructor.name}`;
  }

  /** @internal */
  _enterTree() {
    if (this.object) {
      if (this._shader) this.object.material = this.drawn();
      return;
    }
    // a script class that declares `mesh = …` (or material, shadows) as a field replaced the accessor with a plain
    // value: put the accessor back so later assignments redraw
    for (const k of MESH_KEYS) {
      const d = Object.getOwnPropertyDescriptor(this, k);
      if (d && "value" in d) {
        const rec = this as unknown as Record<string, unknown>;
        delete rec[k];
        ownAccessor(this, k);
        rec[k] = d.value;
      }
    }
    if (!this._mesh) throw new Error(`${this.where()} needs mesh: { shape: 'box', size: [1, 1, 1] } (or sphere, plane, cylinder, capsule, cone, torus) or a three.js geometry`);
    this.object = new THREE.Mesh(this._mesh, this.drawn());
    this.object.name = "mesh";
    this.object.castShadow = this._shadows;
    this.object.receiveShadow = this._shadows;
    markPart(this.object);
    this.add(this.object);
  }
}
builtin(MeshInstance3D);

/** Defines key on n as an own, enumerable property that uses MeshInstance3D's getter and setter. */
function ownAccessor(n: MeshInstance3D, key: (typeof MESH_KEYS)[number]) {
  const d = Object.getOwnPropertyDescriptor(MeshInstance3D.prototype, key)!;
  Object.defineProperty(n, key, { get: d.get, set: d.set, enumerable: true, configurable: true });
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _eye = new THREE.Vector3();
const _at = new THREE.Vector3();

/** Turns a node so its -Z axis points at a world point: the way cameras and lights face (models face +Z). */
function aimMinusZ(n: Node3D, x: VectorLike | number, y?: number, z?: number) {
  if (typeof x === "number") _at.set(x, y ?? 0, z ?? 0);
  else _at.copy(vec3(x, `${n.name || n.type}.lookAt`, _at));
  n.updateWorldMatrix(true, false);
  _eye.setFromMatrixPosition(n.matrixWorld);
  _m.lookAt(_eye, _at, n.up);
  n.quaternion.setFromRotationMatrix(_m);
  if (n.parent) {
    _m.extractRotation(n.parent.matrixWorld);
    _q.setFromRotationMatrix(_m);
    n.quaternion.premultiply(_q.invert());
  }
}

/** The camera the game renders through. The first one in the tree is current, or the one with `current: true`. */
export class Camera3D extends Node3D {
  /** Vertical field of view in degrees. */
  fov = 70;
  near = 0.05;
  far = 2000;
  /** Out of the tree: whether it draws when it enters. */
  private _current = false;
  readonly camera: THREE.PerspectiveCamera;

  constructor() {
    super();
    this.type = "Camera3D";
    this.camera = new THREE.PerspectiveCamera(this.fov, 16 / 9, this.near, this.far);
    this.camera.name = "lens";
    markPart(this.camera);
    this.add(this.camera);
    currentField(this);
  }

  /**
   * Whether the game draws through this camera. In the tree it reads true for the one camera that draws and false for
   * every other. Set it to true and this camera draws (the one that drew reads false from then on). Set it to false on
   * the camera that draws and the next camera in the tree draws instead. Out of the tree it says whether the camera
   * draws when it enters.
   */
  get current(): boolean {
    const tree = this.tree;
    if (!tree) return this._current;
    return (tree.camera ?? firstCamera(tree, null)) === this.camera;
  }
  set current(on: boolean) {
    const tree = this.tree;
    if (tree && on) {
      const prev = tree.camera?.parent;
      if (prev instanceof Camera3D && prev.camera === tree.camera && prev !== this) prev._current = false;
      tree.camera = this.camera;
    } else if (tree && this.current) tree.camera = firstCamera(tree, this.camera);
    this._current = !!on;
  }

  /** @internal */
  _enterTree() {
    // a script class that declares `current = true` as a field replaced the accessor with a plain value: put it back
    const d = Object.getOwnPropertyDescriptor(this, "current");
    if (d && "value" in d) {
      delete (this as Partial<Camera3D>).current;
      currentField(this);
      this._current = !!d.value;
    }
    this.camera.fov = this.fov;
    this.camera.near = this.near;
    this.camera.far = this.far;
    this.camera.updateProjectionMatrix();
    if (this._current || !this.tree!.camera) this.current = true;
  }
  /** Draws through this camera: the same as `current = true`. */
  makeCurrent() {
    this.current = true;
  }
  /** The same as reading `current`. */
  isCurrent() {
    return this.current;
  }
  /** Points the camera at a world point (its -Z axis, the way it looks). */
  override lookAt(x: VectorLike | number, y?: number, z?: number) {
    aimMinusZ(this, x, y, z);
  }
  /** @internal */
  _preRender() {
    if (this.camera.fov !== this.fov || this.camera.near !== this.near || this.camera.far !== this.far) {
      this.camera.fov = this.fov;
      this.camera.near = this.near;
      this.camera.far = this.far;
      this.camera.updateProjectionMatrix();
    }
  }
}
builtin(Camera3D);

/** Defines `current` on a camera as an own, enumerable property (it lists and inspects like a field) with Camera3D's accessor. */
function currentField(n: Camera3D) {
  const d = Object.getOwnPropertyDescriptor(Camera3D.prototype, "current")!;
  Object.defineProperty(n, "current", { get: d.get, set: d.set, enumerable: true, configurable: true });
}

/**
 * The first camera the game has in tree.scene other than `skip`, depth first in children order: a Camera3D's lens or
 * a THREE camera a script added. What draws when tree.camera is null. The walk is engine.ts's walkGame: it goes into
 * no object the engine made for a node (a Camera3D's lens is the one it visits) and into no CubeCamera.
 */
function firstCamera(tree: SceneTree, skip: THREE.Camera | null): THREE.Camera | null {
  const walk = (o: THREE.Object3D): THREE.Camera | null => {
    if (isPart(o) && o !== tree.root) return o.parent instanceof Camera3D && o.parent.camera === o && o !== skip ? o.parent.camera : null;
    if ((o as THREE.Camera).isCamera && o !== skip) return o as THREE.Camera;
    if (o.type === "CubeCamera") return null;
    for (const c of o.children) {
      const found = walk(c);
      if (found) return found;
    }
    return null;
  };
  return walk(tree.scene);
}

/** Where a light shines: a world point (`target`), a world direction (`direction`), or null for neither. */
type Aim = [number, number, number] | THREE.Vector3 | null;
type Aimed = Node3D & { target: Aim; direction: Aim; _target: Aim; _direction: Aim };
const AIM_KEYS = ["target", "direction"] as const;

const _pos = new THREE.Vector3();
const _dir = new THREE.Vector3();
/** Scratch for shadowAutoRange's per-frame bounds measure (see shadowBounds). */
const _bounds = new THREE.Box3();
const _sphere = new THREE.Sphere();

/**
 * `v` as an aim, checked: [x, y, z], { x, y, z } or a THREE.Vector3 of finite numbers, or null. { x, y, z } becomes the
 * Vector3 vec3 makes of it; an array or a Vector3 is kept as it is given (a light aimed at a node's position follows
 * it). A NaN (a direction divided by a zero length) would put the light at NaN, and it would go dark with no error.
 */
function checkAim(given: unknown, what: string): Aim {
  if (given === null) return null;
  const v = given && typeof given === "object" && !Array.isArray(given) ? (asVec3(given, new THREE.Vector3()) ?? given) : given;
  const vector = (v as THREE.Vector3 | undefined)?.isVector3 === true;
  const xyz = vector ? (v as THREE.Vector3).toArray() : v;
  if (Array.isArray(xyz) && xyz.length === 3 && xyz.every((x) => Number.isFinite(x))) return v as Aim;
  const items = Array.isArray(xyz) ? `[${xyz.map((x) => (typeof x === "number" ? String(x) : describe(x))).join(", ")}]` : null;
  const got = items === null ? describe(v) : vector ? `Vector3 ${items}` : items;
  throw new Error(`${what} must be [x, y, z], { x, y, z } or a THREE.Vector3 of finite numbers, or null, got ${got}`);
}

/**
 * Defines a light's `target` or `direction` as an own, enumerable field (it lists and inspects like the fields of
 * other nodes) that checks what it is set to: a bad value fails where it is written, at the node() call or the line
 * of the script that sets it, in every mode.
 */
function aimField(n: Aimed, key: (typeof AIM_KEYS)[number]) {
  const own = key === "target" ? "_target" : "_direction";
  Object.defineProperty(n, key, {
    get: () => n[own],
    set: (v: unknown) => {
      n[own] = checkAim(v, `${n._at ? n._at + ": " : ""}${n.constructor.name}.${key}`);
    },
    enumerable: true,
    configurable: true,
  });
}

/** A script class that declares `target = …` (or direction) as a field replaced the checked field with a plain value: put the check back. */
function keepAimChecked(n: Aimed) {
  for (const key of AIM_KEYS) {
    const d = Object.getOwnPropertyDescriptor(n, key);
    if (d && "value" in d) {
      delete (n as Partial<Aimed>)[key];
      aimField(n, key);
      n[key] = d.value;
    }
  }
}

/**
 * The way a light shines, in world space (a unit vector): from the node toward `target`, or along `direction`, else
 * along the node's −Z. A target at the node's own position gives no direction, so the −Z aim holds there too. It
 * reads the node and never writes its rotation.
 */
function shineDirection(n: Aimed, out: THREE.Vector3): THREE.Vector3 {
  const aim = (v: THREE.Vector3 | [number, number, number]) => ((v as THREE.Vector3).isVector3 ? out.copy(v as THREE.Vector3) : out.fromArray(v as number[]));
  n.updateWorldMatrix(true, false);
  if (n.target !== null) aim(n.target).sub(_pos.setFromMatrixPosition(n.matrixWorld));
  else if (n.direction !== null) aim(n.direction);
  else out.set(0, 0, 0);
  if (out.lengthSq() === 0) return out.set(0, 0, -1).transformDirection(n.matrixWorld);
  return out.normalize();
}

/** The camera each tree's game draws from (tree.camera, else the first THREE camera in its scene; null for none). */
const gameCameras = new WeakMap<SceneTree, THREE.Camera | null>();

/** @internal for the engine: the game camera of the frame it is about to prepare, found once for every light. */
export function _setGameCamera(tree: SceneTree, cam: THREE.Camera | null) {
  gameCameras.set(tree, cam);
}

/** The point a camera looks at, for lights whose shadows follow it: 12 m in front of it. */
function cameraFocus(cam: THREE.Camera | null, out: THREE.Vector3) {
  if (!cam) return out.set(0, 0, 0);
  cam.updateWorldMatrix(true, false);
  const p = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
  const dir = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld);
  return out.copy(p).addScaledVector(dir, 12);
}

/**
 * The bounds of what actually lands in a shadow map: the visible meshes that cast or receive shadows. Hidden props
 * (pooled bullets parked below the map, inactive arena levels) and scenery that casts nothing (cloud drifts) are left
 * out — invisible subtrees are skipped whole — so the box fits the play space instead of every object in the scene.
 * Measuring everything would let one stray parked mesh or a distant cloud ring inflate the frustum and cost the
 * arena its shadow resolution. World space; `out` is filled and returned.
 */
function shadowBounds(scene: THREE.Object3D, out: THREE.Box3): THREE.Box3 {
  out.makeEmpty();
  const b = new THREE.Box3();
  scene.updateWorldMatrix(true, true);
  const visit = (o: THREE.Object3D) => {
    if (!o.visible) return; // an invisible node takes its whole subtree with it
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry && (mesh.castShadow || mesh.receiveShadow)) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      if (mesh.geometry.boundingBox) {
        b.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
        out.union(b);
      }
    }
    for (const c of o.children) visit(c);
  };
  visit(scene);
  return out;
}

/**
 * Sunlight from the node's −Z (rotate the node to aim it), or toward `target` (a world point, seen from the node's
 * position), or along `direction` (a world direction). It casts shadows unless `shadows: false`; they cover
 * `shadowRange` metres around what the camera looks at, and follow it — or, with `shadowAutoRange`, cover the
 * whole scene. Each shadow-casting light draws the scene again into its shadow map, so a fill light usually wants
 * `shadows: false`.
 */
export class DirectionalLight3D extends Node3D {
  color = "#ffffff";
  energy = 2.5;
  shadows = true;
  shadowRange = 20;
  /**
   * Size and centre the shadow box on the scene's own bounds instead of a fixed `shadowRange` around the camera's
   * focus. The camera-focus box (the default) drifts off a big arena as the camera orbits, so its far half loses
   * shadows; this fits the box to what is actually in the scene, so the whole of it stays shadowed from any angle.
   * One flag instead of a hand-guessed range. Recomputed when nodes enter or leave, not every frame.
   */
  shadowAutoRange = false;
  /** A world point to shine at, from the node's position ([x, y, z], { x, y, z } or a Vector3). It wins over `direction`. */
  declare target: Aim;
  /** A world direction to shine along ([x, y, z], { x, y, z } or a Vector3). */
  declare direction: Aim;
  /** @internal */
  _target: Aim = null;
  /** @internal */
  _direction: Aim = null;
  readonly light = new THREE.DirectionalLight();

  /** Points the light at a world point (its -Z axis, the way it shines). */
  override lookAt(x: VectorLike | number, y?: number, z?: number) {
    aimMinusZ(this, x, y, z);
  }
  constructor() {
    super();
    this.type = "DirectionalLight3D";
    this.rotation.set(-0.9, 0.5, 0);
    for (const k of AIM_KEYS) aimField(this, k);
  }
  /** @internal */
  _enterTree() {
    // counted first: _exitTree uncounts it even when entering throws
    this.tree!.lights++;
    keepAimChecked(this);
    const l = this.light;
    l.color.set(this.color);
    l.intensity = this.energy;
    l.castShadow = this.shadows;
    l.shadow.mapSize.set(2048, 2048);
    l.shadow.bias = -0.0005;
    l.shadow.normalBias = 0.02;
    markPart(l, l.target);
    this.tree!.scene.add(l, l.target);
  }
  /** @internal */
  _exitTree() {
    this.light.removeFromParent();
    this.light.target.removeFromParent();
    if (this.tree) this.tree.lights--;
  }
  /** @internal */
  _preRender() {
    const l = this.light;
    l.color.set(this.color);
    l.intensity = this.energy;
    l.castShadow = this.shadows;
    // the aim sets the direction; the target stays on whatever the shadows should cover — the camera's focus (the
    // default) or the middle of the scene (shadowAutoRange)
    const dir = shineDirection(this, _dir);
    const cam = l.shadow.camera;
    if (this.shadowAutoRange) {
      // measure what actually lands in the shadow map — the visible meshes that cast or receive shadows, so parked
      // props and non-casting scenery don't inflate it — and fit the box to that, centred on it, so the whole play
      // space stays shadowed wherever the camera looks. The shadow-map render dwarfs this CPU measure, so doing it
      // per frame is free and stays right across level-visibility swaps.
      const s = shadowBounds(this.tree!.scene, _bounds).getBoundingSphere(_sphere);
      if (Number.isFinite(s.radius) && s.radius > 0) {
        const r = s.radius * 1.1 + 2; // lateral half-extent: the sphere's radius plus a margin
        const back = s.radius + 60; // the light sits this far behind the bounds centre, along the aim
        l.target.position.copy(s.center);
        l.position.copy(s.center).addScaledVector(dir, -back);
        if (cam.right !== r) {
          cam.left = -r;
          cam.right = r;
          cam.top = r;
          cam.bottom = -r;
          cam.near = 1;
          cam.far = 2 * s.radius + 150; // the sphere's far edge sits at back + radius = 2·radius + 60, inside this
          cam.updateProjectionMatrix();
        }
        l.target.updateMatrixWorld();
        return;
      }
      // empty or degenerate scene: fall through to the camera-focus default
    }
    // the three.js target stays on what the camera looks at, so the shadows follow it
    const focus = cameraFocus(gameCameras.get(this.tree!) ?? null, new THREE.Vector3());
    l.target.position.copy(focus);
    l.position.copy(focus).addScaledVector(dir, -60);
    const r = this.shadowRange;
    if (cam.right !== r) {
      cam.left = -r;
      cam.right = r;
      cam.top = r;
      cam.bottom = -r;
      cam.near = 1;
      cam.far = 150;
      cam.updateProjectionMatrix();
    }
    l.target.updateMatrixWorld();
  }
}
builtin(DirectionalLight3D);

/** A point light (Godot's OmniLight3D). */
export class OmniLight3D extends Node3D {
  color = "#ffffff";
  energy = 20;
  /** How far it reaches, in metres (0: no limit). */
  range = 10;
  /** Point-light shadows draw the scene six more times: off by default. */
  shadows = false;
  readonly light = new THREE.PointLight();

  constructor() {
    super();
    this.type = "OmniLight3D";
    markPart(this.light);
    this.add(this.light);
  }
  /** @internal */
  _enterTree() {
    this._preRender();
    this.tree!.lights++;
  }
  /** @internal */
  _exitTree() {
    if (this.tree) this.tree.lights--;
  }
  /** @internal */
  _preRender() {
    this.light.color.set(this.color);
    this.light.intensity = this.energy;
    this.light.distance = this.range;
    this.light.castShadow = this.shadows;
  }
}
builtin(OmniLight3D);

/**
 * A cone of light along the node's −Z, or toward `target` (a world point), or along `direction` (a world direction).
 * `angle` is the cone's half angle in radians.
 */
export class SpotLight3D extends Node3D {
  color = "#ffffff";
  energy = 30;
  range = 15;
  angle = Math.PI / 6;
  shadows = false;
  /** A world point to shine at ([x, y, z], { x, y, z } or a Vector3). It wins over `direction`. */
  declare target: Aim;
  /** A world direction to shine along ([x, y, z], { x, y, z } or a Vector3). */
  declare direction: Aim;
  /** @internal */
  _target: Aim = null;
  /** @internal */
  _direction: Aim = null;
  readonly light = new THREE.SpotLight();

  /** Points the light at a world point (its -Z axis, the way it shines). */
  override lookAt(x: VectorLike | number, y?: number, z?: number) {
    aimMinusZ(this, x, y, z);
  }
  constructor() {
    super();
    this.type = "SpotLight3D";
    markPart(this.light, this.light.target);
    this.add(this.light, this.light.target);
    // three puts a new SpotLight 1 m up, which tilted the cone; it shines from the node
    this.light.position.set(0, 0, 0);
    this.light.target.position.set(0, 0, -1);
    for (const k of AIM_KEYS) aimField(this, k);
  }
  /** @internal */
  _enterTree() {
    // counted first: _exitTree uncounts it even when entering throws
    this.tree!.lights++;
    keepAimChecked(this);
    this._preRender();
  }
  /** @internal */
  _exitTree() {
    if (this.tree) this.tree.lights--;
  }
  /** @internal */
  _preRender() {
    this.light.color.set(this.color);
    this.light.intensity = this.energy;
    this.light.distance = this.range;
    this.light.angle = this.angle;
    this.light.castShadow = this.shadows;
    // the target is the node's child: one metre along the way the light shines, in the node's space
    const dir = shineDirection(this, _dir);
    const t = this.light.target;
    t.position.copy(this.worldToLocal(_pos.setFromMatrixPosition(this.matrixWorld).add(dir)));
    t.updateMatrixWorld();
  }
}
builtin(SpotLight3D);

let roomEnv: THREE.Texture | null = null;

/**
 * The sky, ambient light and fog. `background`: a colour, or [top, bottom] for a gradient sky. `environment: 'studio'`
 * gives metal and glossy materials something to reflect; `environmentIntensity` sets how strong (it brightens every
 * surface a little, so it stays low: lights light the scene, the environment makes metal look like metal).
 * The ambient light, exposure and environment follow changes at any time; background and fog are read when it enters.
 */
export class WorldEnvironment extends Node3D {
  background: string | [string, string] = ["#7fb2e5", "#dfe9f2"];
  ambientColor = "#ffffff";
  ambientEnergy = 0.6;
  /** Ground colour of the ambient light (a hemisphere light: sky above, ground below). */
  groundColor = "#6b5a48";
  /** { color, near, far } for linear fog, or { color, density } for exponential fog. */
  fog: { color: string; near?: number; far?: number; density?: number } | null = null;
  environment: "none" | "studio" = "none";
  /** How strong the environment's reflections are (three.js's scene.environmentIntensity; 1 is its full strength). */
  environmentIntensity = 0.3;
  exposure = 1;
  private _hemi = new THREE.HemisphereLight();

  constructor() {
    super();
    this.type = "WorldEnvironment";
  }
  /** @internal */
  _enterTree() {
    const tree = this.tree!;
    const scene = tree.scene;
    scene.background = Array.isArray(this.background) ? gradient(this.background[0], this.background[1]) : new THREE.Color(this.background);
    markPart(this._hemi);
    scene.add(this._hemi);
    if (this.fog) {
      scene.fog = this.fog.density !== undefined ? new THREE.FogExp2(this.fog.color, this.fog.density) : new THREE.Fog(this.fog.color, this.fog.near ?? 10, this.fog.far ?? 80);
    }
    this._preRender();
    tree.lights++;
  }
  /** @internal */
  _preRender() {
    this._hemi.color.set(this.ambientColor);
    this._hemi.groundColor.set(this.groundColor);
    this._hemi.intensity = this.ambientEnergy;
    const data = this.tree!.scene.userData;
    data.exposure = this.exposure;
    data.environment = this.environment;
    data.environmentIntensity = this.environmentIntensity;
  }
  /** @internal */
  _exitTree() {
    const scene = this.tree?.scene;
    this._hemi.removeFromParent();
    if (scene) {
      scene.background = null;
      scene.fog = null;
      scene.environment = null;
      delete scene.userData.exposure;
      delete scene.userData.environment;
      delete scene.userData.environmentIntensity;
      this.tree!.lights--;
    }
  }
}
builtin(WorldEnvironment);

/** A vertical gradient as a background texture. */
export function gradient(top: string, bottom: string): THREE.Texture {
  if (typeof document === "undefined") return new THREE.Texture();
  const c = document.createElement("canvas");
  c.width = 4;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** The studio reflections texture (RoomEnvironment through PMREM), made once per renderer. */
export function studioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  if (!roomEnv) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    roomEnv = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
  }
  return roomEnv;
}

/** Counts down `waitTime` seconds of game time, then emits `timeout`. `oneShot` stops it after one. */
export class Timer extends Node3D {
  waitTime = 1;
  oneShot = false;
  autostart = false;
  /** Seconds left; 0 when stopped. */
  timeLeft = 0;
  private _running = false;

  constructor() {
    super();
    this.type = "Timer";
  }
  /** @internal */
  _enterTree() {
    if (this.autostart && !this._running) this.start();
  }
  start(time?: number) {
    if (time !== undefined) this.waitTime = time;
    this.timeLeft = this.waitTime;
    this._running = true;
  }
  stop() {
    this._running = false;
    this.timeLeft = 0;
  }
  isStopped() {
    return !this._running;
  }
  /** @internal */
  _tick(dt: number) {
    if (!this._running) return;
    this.timeLeft -= dt;
    if (this.timeLeft > 1e-9) return;
    if (this.oneShot) this.stop();
    else this.timeLeft += this.waitTime;
    this.emit("timeout");
  }
}
builtin(Timer);
