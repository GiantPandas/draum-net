import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import * as THREE from "three";
import { asEngine } from "./harness/context.js";
import { natives } from "./harness/natives.js";
import { asVec3, builtin, Node3D, ownAccessor, vec3, type VectorLike } from "./node.js";

/**
 * Physics through Rapier's deterministic build, in Godot's shapes: bodies are nodes, their shapes are CollisionShape3D
 * children, areas report what enters them with signals.
 */

let ready: Promise<void> | null = null;
/** Loads Rapier's wasm (once per page). */
export function initPhysics(): Promise<void> {
  ready ??= RAPIER.init();
  return ready;
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();

function groups(layer: number, mask: number): number {
  return ((layer & 0xffff) << 16) | (mask & 0xffff);
}

/** A place and an orientation in world space. */
export interface Pose {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
}
const pose = (): Pose => ({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion() });

function bodyPose(rb: RAPIER.RigidBody, out: Pose): Pose {
  const t = rb.translation();
  const r = rb.rotation();
  out.position.set(t.x, t.y, t.z);
  out.quaternion.set(r.x, r.y, r.z, r.w);
  return out;
}

/**
 * Kinematic bodies are velocity based: before a step this sets the velocities that take the body to `to` in that step
 * (Rapier turns a body about its centre of mass), and after the step they go back to zero. So between steps a moving
 * platform has no velocity, and Rapier's character controller does not drag what stands on it along on some ticks
 * and not on others; riders are carried by CharacterBody3D instead, every tick.
 */
function driveTo(rb: RAPIER.RigidBody, to: Pose, dt: number) {
  const from = bodyPose(rb, _now);
  const dq = _dq.copy(to.quaternion).multiply(_qi.copy(from.quaternion).invert());
  if (dq.w < 0) dq.set(-dq.x, -dq.y, -dq.z, -dq.w);
  const lc = rb.localCom();
  const com = _c.set(lc.x, lc.y, lc.z);
  const lin = _c2.copy(com).applyQuaternion(to.quaternion).add(to.position).sub(com.applyQuaternion(from.quaternion).add(from.position));
  lin.divideScalar(dt);
  const s = Math.hypot(dq.x, dq.y, dq.z);
  const k = s > 1e-12 ? (2 * Math.atan2(s, dq.w)) / s / dt : 0;
  rb.setLinvel({ x: lin.x, y: lin.y, z: lin.z }, true);
  rb.setAngvel({ x: dq.x * k, y: dq.y * k, z: dq.z * k }, true);
}

function stop(rb: RAPIER.RigidBody) {
  rb.setLinvel({ x: 0, y: 0, z: 0 }, false);
  rb.setAngvel({ x: 0, y: 0, z: 0 }, false);
}

const _now = pose();
const _from = pose();
const _to = pose();
const _dq = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _c = new THREE.Vector3();
const _c2 = new THREE.Vector3();
const _size = new THREE.Vector3();
const _rayFrom = new THREE.Vector3();
const _rayTo = new THREE.Vector3();
const _i = new THREE.Vector3();
const _at = new THREE.Vector3();

/** Two bodies or areas that touch, with how many of their collider pairs touch. */
interface Pair {
  key: string;
  a: CollisionObject3D;
  b: CollisionObject3D;
  n: number;
}

export interface RayHit {
  node: CollisionObject3D;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  distance: number;
}

export interface SlideCollision {
  /** The body that was hit. */
  collider: CollisionObject3D | null;
  /** The surface's normal, pointing toward this body. */
  normal: THREE.Vector3;
  position: THREE.Vector3;
}

/** A tree's physics world. */
export class Physics {
  readonly world: RAPIER.World;
  private events = new RAPIER.EventQueue(true);
  private owners = new Map<number, CollisionObject3D>();
  private objects = new Set<CollisionObject3D>();
  private pairs = new Map<string, Pair>();
  /** The pairs each body or area is in: removing one goes through its own pairs, not every pair. */
  private pairsOf = new Map<CollisionObject3D, Set<Pair>>();
  /**
   * Colliders removed before this step because their shape changed or was switched off. Their owners stay known
   * until the step's events are read, and what they stop touching counts after what their new colliders start to
   * touch: a resized shape reports no exit and no entry.
   */
  private retired = new Set<number>();
  /** ms spent in the last step. */
  lastMs = 0;

  constructor(
    gravity: number,
    readonly dt: number,
  ) {
    this.world = new RAPIER.World({ x: 0, y: gravity, z: 0 });
    this.world.timestep = dt;
  }

  get bodyCount() {
    return this.objects.size;
  }

  /** @internal */
  _add(obj: CollisionObject3D) {
    this.objects.add(obj);
    for (const c of obj._colliders) this.owners.set(c.handle, obj);
  }

  /** @internal removes a body and tells what it overlapped that it is gone */
  _remove(obj: CollisionObject3D) {
    for (const p of this.pairsOf.get(obj) ?? []) {
      this.pairs.delete(p.key);
      const other = p.a === obj ? p.b : p.a;
      this.pairsOf.get(other)!.delete(p);
      if (other.tree) exited(other, obj);
    }
    this.pairsOf.delete(obj);
    for (const c of obj._colliders) this.owners.delete(c.handle);
    this.objects.delete(obj);
    if (obj._rb) this.world.removeRigidBody(obj._rb);
  }

  /** @internal a collider made for a body that is in the world already (its shape changed) */
  _addCollider(obj: CollisionObject3D, c: RAPIER.Collider) {
    this.owners.set(c.handle, obj);
  }

  /** @internal removes a collider of a body that stays (its shape changed or was switched off); see retired */
  _retire(c: RAPIER.Collider) {
    this.retired.add(c.handle);
    this.world.removeCollider(c, true);
  }

  /** @internal the bodies and areas `obj` touches now */
  _touching(obj: CollisionObject3D): CollisionObject3D[] {
    return [...(this.pairsOf.get(obj) ?? [])].map((p) => (p.a === obj ? p.b : p.a));
  }

  ownerOf(c: RAPIER.Collider | null | undefined): CollisionObject3D | null {
    return c ? (this.owners.get(c.handle) ?? null) : null;
  }

  /**
   * One step: characters standing on moving bodies move with them, kinematic bodies follow their nodes, the world
   * steps, dynamic bodies move their nodes, signals fire.
   */
  step(root: THREE.Object3D) {
    const t0 = natives.now();
    root.updateMatrixWorld();
    let carried = false;
    for (const o of this.objects) if (o._carry()) carried = true;
    if (carried) root.updateMatrixWorld();
    for (const o of this.objects) {
      o._syncColliders();
      o._beforeStep();
    }
    // engine scope: Rapier's wasm glue reads the clock, which must be the browser's
    asEngine(() => this.world.step(this.events));
    for (const o of this.objects) o._afterStep();
    const late: [number, number][] = [];
    this.events.drainCollisionEvents((h1, h2, started) => {
      if (!started && (this.retired.has(h1) || this.retired.has(h2))) late.push([h1, h2]);
      else this.contact(h1, h2, started);
    });
    for (const [h1, h2] of late) this.contact(h1, h2, false);
    for (const h of this.retired) this.owners.delete(h);
    this.retired.clear();
    this.lastMs = natives.now() - t0;
  }

  /** Two colliders start or stop touching: their owners enter or exit each other when it is their first or last pair. */
  private contact(h1: number, h2: number, started: boolean) {
    const a = this.owners.get(h1);
    const b = this.owners.get(h2);
    if (!a || !b || a === b || related(a, b)) return;
    const key = a.id < b.id ? `${a.id}:${b.id}` : `${b.id}:${a.id}`;
    const p = this.pairs.get(key);
    if (started) {
      if (p) p.n++;
      else {
        const made = { key, a, b, n: 1 };
        this.pairs.set(key, made);
        for (const o of [a, b]) {
          const mine = this.pairsOf.get(o);
          if (mine) mine.add(made);
          else this.pairsOf.set(o, new Set([made]));
        }
        entered(a, b);
        entered(b, a);
      }
    } else if (p && --p.n <= 0) {
      this.pairs.delete(key);
      this.pairsOf.get(a)!.delete(p);
      this.pairsOf.get(b)!.delete(p);
      exited(a, b);
      exited(b, a);
    }
  }

  /**
   * The first solid body a ray from `from` to `to` hits. `areas: true` hits areas too. The points are [x, y, z],
   * { x, y, z } or Vector3s; the hit's point and normal are Vector3s.
   */
  raycast(from: VectorLike, to: VectorLike, opts: { mask?: number; exclude?: CollisionObject3D[]; areas?: boolean } = {}): RayHit | null {
    const a = vec3(from, "physics.raycast's from", _rayFrom);
    const dir = _v.copy(vec3(to, "physics.raycast's to", _rayTo)).sub(a);
    const len = dir.length();
    if (len < 1e-9) return null;
    dir.divideScalar(len);
    const ray = new RAPIER.Ray({ x: a.x, y: a.y, z: a.z }, { x: dir.x, y: dir.y, z: dir.z });
    const exclude = new Set(opts.exclude ?? []);
    const hit = this.world.castRayAndGetNormal(
      ray,
      len,
      true,
      opts.areas ? undefined : RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      groups(0xffff, opts.mask ?? 0xffff),
      undefined,
      undefined,
      exclude.size ? (c) => !exclude.has(this.owners.get(c.handle)!) : undefined,
    );
    if (!hit) return null;
    const node = this.owners.get(hit.collider.handle);
    if (!node) return null;
    return {
      node,
      point: new THREE.Vector3(a.x + dir.x * hit.timeOfImpact, a.y + dir.y * hit.timeOfImpact, a.z + dir.z * hit.timeOfImpact),
      normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
      distance: hit.timeOfImpact,
    };
  }

  /** The bodies (and areas, with `areas: true`) that overlap a sphere. `center` is [x, y, z], { x, y, z } or a Vector3. */
  overlapSphere(center: VectorLike, radius: number, opts: { mask?: number; areas?: boolean } = {}): CollisionObject3D[] {
    const out = new Set<CollisionObject3D>();
    const at = vec3(center, "physics.overlapSphere's center", _rayFrom);
    this.world.intersectionsWithShape(
      { x: at.x, y: at.y, z: at.z },
      { x: 0, y: 0, z: 0, w: 1 },
      new RAPIER.Ball(radius),
      (c) => {
        const o = this.owners.get(c.handle);
        if (o) out.add(o);
        return true;
      },
      opts.areas ? undefined : RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      groups(0xffff, opts.mask ?? 0xffff),
    );
    return [...out];
  }

  private debug: THREE.LineSegments | null = null;
  /** Lines of every collider, for the dev page's physics view. */
  debugLines(): THREE.LineSegments {
    if (!this.debug) {
      const geo = new THREE.BufferGeometry();
      this.debug = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true }));
      this.debug.name = "physics-debug";
      this.debug.renderOrder = 999;
      this.debug.frustumCulled = false;
    }
    const { vertices, colors } = this.world.debugRender();
    const geo = this.debug.geometry;
    geo.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 4));
    return this.debug;
  }

  dispose() {
    this.world.free();
    this.events.free();
  }
}

function related(a: THREE.Object3D, b: THREE.Object3D) {
  for (let p = a.parent; p; p = p.parent) if (p === b) return true;
  for (let p = b.parent; p; p = p.parent) if (p === a) return true;
  return false;
}

function entered(self: CollisionObject3D, other: CollisionObject3D) {
  if (self instanceof Area3D) {
    if (other instanceof Area3D) {
      self._areas.add(other);
      self.emit("areaEntered", other);
    } else {
      self._bodies.add(other);
      self.emit("bodyEntered", other);
    }
  } else if (self instanceof RigidBody3D && self.contactMonitor && !(other instanceof Area3D)) {
    self.emit("bodyEntered", other);
  }
}

function exited(self: CollisionObject3D, other: CollisionObject3D) {
  if (self instanceof Area3D) {
    if (other instanceof Area3D) {
      if (self._areas.delete(other)) self.emit("areaExited", other);
    } else if (self._bodies.delete(other)) self.emit("bodyExited", other);
  } else if (self instanceof RigidBody3D && self.contactMonitor && !(other instanceof Area3D)) {
    self.emit("bodyExited", other);
  }
}

// ---- shapes -------------------------------------------------------------------------------------------------------

export type ShapeKind = "box" | "sphere" | "capsule" | "cylinder" | "convex" | "trimesh";

/**
 * A collision shape for the body it is a direct child of. `box` (size), `sphere` (radius), `capsule` and `cylinder`
 * (radius, height; along Y), `convex` and `trimesh` (from meshes). `fit: 'model'` sizes it to the node named model
 * among its siblings (`fit: true`: everything the body draws); sizes given as well win over the fitted ones.
 *
 * Its fields can be changed while the game runs: a new shape, size (also `size[1] = 2`), radius, height or fit, a
 * move, a turn or a scale of the shape node, and `disabled` rebuild its collider in the next physics step. Shapes
 * added to a body or removed from it count from that step too. A resized area reports nothing; a shape switched off
 * reports what it touched leaving.
 */
export class CollisionShape3D extends Node3D {
  shape: ShapeKind = "box";
  /** A box's size: [x, y, z], { x, y, z } or a Vector3. None (undefined or null) is 1 m, or the fitted size. */
  size: VectorLike | null | undefined = undefined;
  radius: number | undefined = undefined;
  height: number | undefined = undefined;
  fit: string | boolean | undefined = undefined;
  disabled = false;

  constructor() {
    super();
    this.type = "CollisionShape3D";
  }

  /** @internal the Rapier collider description, placed in the body's frame (body world transform without scale) */
  _desc(body: CollisionObject3D, bodyInv: THREE.Matrix4): RAPIER.ColliderDesc {
    const kind = this.shape;
    const where = `${this._at ? this._at + ": " : ""}CollisionShape3D "${this.name || this.shape}" of ${body.name || body.type}`;
    this.updateWorldMatrix(true, false);
    const local = _m.multiplyMatrices(bodyInv, this.matrixWorld);
    local.decompose(_v, _q, _s);
    const offset = _v.clone();
    const rot = _q.clone();
    const scale = _s.clone();

    let target: THREE.Object3D | null = null;
    if (this.fit) {
      target = this.fit === true ? body : body.getNodeOrNull(this.fit);
      if (!target) throw new Error(`${where}: fit "${this.fit}": no such node in ${body.name || body.type}`);
    }

    if (kind === "convex" || kind === "trimesh") {
      const src = target ?? this.parent!;
      const { vertices, indices } = meshData(src, bodyInv, kind === "trimesh");
      if (!vertices.length) throw new Error(`${where}: a ${kind} shape needs meshes to build from (set fit to a node that draws)`);
      const desc = kind === "convex" ? RAPIER.ColliderDesc.convexHull(vertices) : RAPIER.ColliderDesc.trimesh(vertices, indices);
      if (!desc) throw new Error(`${where}: could not build a convex hull (flat or too few points)`);
      return desc;
    }

    let size = new THREE.Vector3(1, 1, 1);
    let center = new THREE.Vector3();
    if (target) {
      const box = boundsIn(target, bodyInv, this);
      if (box.isEmpty()) throw new Error(`${where}: fit "${this.fit}" draws nothing to fit to`);
      box.getSize(size);
      box.getCenter(center);
    }
    const sx = Math.abs(scale.x);
    const sy = Math.abs(scale.y);
    const sz = Math.abs(scale.z);
    let desc: RAPIER.ColliderDesc;
    if (kind === "box") {
      const s = this.size != null ? new THREE.Vector3().copy(vec3(this.size, `${where}: size`)).multiply(new THREE.Vector3(sx, sy, sz)) : size;
      desc = RAPIER.ColliderDesc.cuboid(Math.max(s.x / 2, 1e-3), Math.max(s.y / 2, 1e-3), Math.max(s.z / 2, 1e-3));
    } else if (kind === "sphere") {
      const r = this.radius !== undefined ? this.radius * Math.max(sx, sy, sz) : target ? Math.max(size.x, size.y, size.z) / 2 : 0.5;
      desc = RAPIER.ColliderDesc.ball(Math.max(r, 1e-3));
    } else if (kind === "capsule" || kind === "cylinder") {
      const r = this.radius !== undefined ? this.radius * Math.max(sx, sz) : target ? Math.max(size.x, size.z) / 2 : 0.5;
      const h = this.height !== undefined ? this.height * sy : target ? size.y : 2;
      if (kind === "capsule") desc = RAPIER.ColliderDesc.capsule(Math.max((h - 2 * r) / 2, 1e-3), Math.max(r, 1e-3));
      else desc = RAPIER.ColliderDesc.cylinder(Math.max(h / 2, 1e-3), Math.max(r, 1e-3));
    } else {
      throw new Error(`${where}: unknown shape "${kind}" (box, sphere, capsule, cylinder, convex, trimesh)`);
    }
    const c = target ? center : offset;
    desc.setTranslation(c.x, c.y, c.z);
    if (!target) desc.setRotation({ x: rot.x, y: rot.y, z: rot.z, w: rot.w });
    return desc;
  }
}
builtin(CollisionShape3D);

/**
 * Puts a node's vector accessor (`proto`'s velocity, linearVelocity, upDirection, targetPosition…) on the node as an
 * own, enumerable property, so it lists among the node's fields in its place, and returns the Vector3 it reads. The
 * setter copies into that vector, which stays the node's: `ball.linearVelocity = [0, 5, 0]` does what
 * `ball.linearVelocity.set(0, 5, 0)` does. A script class field of the same name goes into it too (takeNodeFields).
 */
function ownVector(n: Node3D, proto: object, key: string): THREE.Vector3 {
  ownAccessor(n, proto, key);
  return new THREE.Vector3();
}

/** A shape as its collider was built from it: what a change of its fields or of its place is checked against. */
class BuiltShape {
  /** Null while the shape is switched off, or when it could not be built. */
  collider: RAPIER.Collider | null = null;
  readonly disabled: boolean;
  private kind: ShapeKind;
  /** The size as it was given: compared by its numbers when it is a size, else as the value (_desc reported it once). */
  private size: unknown;
  private sized: boolean;
  private sizeIs = new THREE.Vector3();
  private radius: number | undefined;
  private height: number | undefined;
  private fit: string | boolean | undefined;
  private p: THREE.Vector3;
  private q: THREE.Quaternion;
  private s: THREE.Vector3;

  constructor(readonly shape: CollisionShape3D) {
    this.disabled = shape.disabled;
    this.kind = shape.shape;
    this.size = shape.size;
    const v = asVec3(shape.size, this.sizeIs);
    this.sized = v !== null;
    if (v) this.sizeIs.copy(v);
    this.radius = shape.radius;
    this.height = shape.height;
    this.fit = shape.fit;
    this.p = shape.position.clone();
    this.q = shape.quaternion.clone();
    this.s = shape.scale.clone();
  }

  /** True while the shape has the values its collider was built from. */
  same(): boolean {
    const s = this.shape;
    const v = asVec3(s.size, _size);
    const size = v ? this.sized && v.equals(this.sizeIs) : !this.sized && (s.size === this.size || (s.size == null && this.size == null));
    return (
      size &&
      s.shape === this.kind &&
      s.radius === this.radius &&
      s.height === this.height &&
      s.fit === this.fit &&
      s.disabled === this.disabled &&
      s.position.equals(this.p) &&
      s.quaternion.equals(this.q) &&
      s.scale.equals(this.s)
    );
  }
}

/** The bounds of what `target` draws, in the body's frame. */
function boundsIn(target: THREE.Object3D, bodyInv: THREE.Matrix4, skip: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3();
  const b = new THREE.Box3();
  const m = new THREE.Matrix4();
  target.updateWorldMatrix(true, true);
  target.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry || o === skip || (o as THREE.Mesh & { isInstancedMesh2?: boolean }).isInstancedMesh2) return;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    b.copy(mesh.geometry.boundingBox!).applyMatrix4(m.multiplyMatrices(bodyInv, mesh.matrixWorld));
    box.union(b);
  });
  return box;
}

function meshData(target: THREE.Object3D, bodyInv: THREE.Matrix4, withIndex: boolean) {
  const verts: number[] = [];
  const idx: number[] = [];
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  target.updateWorldMatrix(true, true);
  target.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry?.attributes.position) return;
    m.multiplyMatrices(bodyInv, mesh.matrixWorld);
    const pos = mesh.geometry.attributes.position;
    const base = verts.length / 3;
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(m);
      verts.push(p.x, p.y, p.z);
    }
    if (withIndex) {
      const index = mesh.geometry.index;
      if (index) for (let i = 0; i < index.count; i++) idx.push(base + index.getX(i));
      else for (let i = 0; i < pos.count; i++) idx.push(base + i);
    }
  });
  return { vertices: new Float32Array(verts), indices: new Uint32Array(idx) };
}

// ---- bodies -------------------------------------------------------------------------------------------------------

/**
 * The base of bodies and areas (Godot's CollisionObject3D): collision `layer` and `mask` bits, and its shapes.
 * The engine's own state and helpers on these classes start with `_`, so a script's fields and methods with plain
 * names (target, moving, force, follow…) do not replace them.
 */
export abstract class CollisionObject3D extends Node3D {
  /** The layers this object is on (bit field, 16 layers). */
  layer = 1;
  /**
   * The layers this object collides with (bit field; all by default). Two objects touch when each one's mask has a
   * bit of the other's layer: enemies on layer 2 with mask 1 hit the world (layer 1) and the player, not each other.
   */
  mask = 0xffff;
  friction = 0.5;
  bounce = 0;
  /** @internal */
  _rb: RAPIER.RigidBody | null = null;
  /** @internal */
  _colliders: RAPIER.Collider[] = [];

  protected abstract _bodyDesc(): RAPIER.RigidBodyDesc;
  protected _sensor() {
    return false;
  }
  protected _events() {
    return false;
  }
  protected _colliderMass(_count: number): number | undefined {
    return undefined;
  }

  /** @internal */
  _setup() {
    const tree = this.tree!;
    const phys = tree.physics;
    this.updateWorldMatrix(true, false);
    this.matrixWorld.decompose(_v, _q, _s);
    const pos = _v.clone();
    const rot = _q.clone();
    const inv = new THREE.Matrix4().compose(pos, rot, new THREE.Vector3(1, 1, 1)).invert();
    const shapes = this.children.filter((c): c is CollisionShape3D => c instanceof CollisionShape3D);
    // a shape switched off can be switched on later: only a body with no shape at all is a mistake
    if (!shapes.length) {
      tree._warn(`${this.name || this.type}: a ${this.type} without a CollisionShape3D child collides with nothing`, this);
    }
    const desc = this._bodyDesc().setTranslation(pos.x, pos.y, pos.z).setRotation({ x: rot.x, y: rot.y, z: rot.z, w: rot.w });
    this._rb = phys.world.createRigidBody(desc);
    this._mass = this._colliderMass(shapes.filter((s) => !s.disabled).length);
    this._shapes = shapes.map((s) => this._build(new BuiltShape(s), inv));
    this._colliders = this._shapes.flatMap((b) => (b.collider ? [b.collider] : []));
    this._applied = [this.layer, this.mask, this.friction, this.bounce];
    phys._add(this);
    this._collidersChanged();
  }

  /** The shapes its colliders were built from, in children order. */
  private _shapes: BuiltShape[] = [];
  /** The mass each collider was given (RigidBody3D: its mass shared out among its colliders). */
  private _mass: number | undefined = undefined;

  /** Makes the collider of a shape that is switched on. */
  private _build(b: BuiltShape, inv: THREE.Matrix4): BuiltShape {
    if (b.disabled) return b;
    const tree = this.tree!;
    let cd: RAPIER.ColliderDesc;
    try {
      cd = b.shape._desc(this, inv);
    } catch (e) {
      tree._error(e, b.shape, "making its collision shape");
      return b;
    }
    cd.setCollisionGroups(groups(this.layer, this.mask)).setFriction(this.friction).setRestitution(this.bounce);
    if (this._sensor()) cd.setSensor(true).setActiveCollisionTypes(RAPIER.ActiveCollisionTypes.ALL);
    if (this._events()) cd.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
    if (this._mass !== undefined) cd.setMass(this._mass);
    b.collider = tree.physics.world.createCollider(cd, this._rb!);
    return b;
  }

  /** True while its shape children are the ones its colliders were built from, with the same values. */
  private _shapesSame(): boolean {
    let i = 0;
    for (const c of this.children) {
      if (!(c instanceof CollisionShape3D)) continue;
      const b = this._shapes[i++];
      if (b?.shape !== c || !b.same()) return false;
    }
    return i === this._shapes.length;
  }

  /** Builds the colliders of shapes that changed, were added or were switched on; removes those of shapes that went or were switched off. */
  private _rebuild() {
    const phys = this.tree!.physics;
    this.updateWorldMatrix(true, false);
    this.matrixWorld.decompose(_v, _q, _s);
    const inv = new THREE.Matrix4().compose(_v, _q, new THREE.Vector3(1, 1, 1)).invert();
    const old = new Map(this._shapes.map((b) => [b.shape, b]));
    this._shapes = this.children
      .filter((c): c is CollisionShape3D => c instanceof CollisionShape3D)
      .map((s) => {
        const b = old.get(s);
        old.delete(s);
        if (b?.same()) return b;
        if (b?.collider) phys._retire(b.collider);
        const made = this._build(new BuiltShape(s), inv);
        if (made.collider) phys._addCollider(this, made.collider);
        return made;
      });
    for (const b of old.values()) if (b.collider) phys._retire(b.collider);
    this._colliders = this._shapes.flatMap((b) => (b.collider ? [b.collider] : []));
    this._collidersChanged();
  }

  /** @internal its colliders were made, or made again because a shape changed */
  protected _collidersChanged() {}

  private _applied: number[] = [];
  /** @internal shapes, mass, layer, mask, friction and bounce changed since setup go to the colliders */
  _syncColliders() {
    if (!this._shapesSame()) this._rebuild();
    const mass = this._colliderMass(this._colliders.length);
    if (mass !== this._mass) {
      for (const c of this._colliders) c.setMass(mass!);
      this._mass = mass;
    }
    const a = this._applied;
    if (a[0] === this.layer && a[1] === this.mask && a[2] === this.friction && a[3] === this.bounce) return;
    for (const c of this._colliders) {
      c.setCollisionGroups(groups(this.layer, this.mask));
      c.setFriction(this.friction);
      c.setRestitution(this.bounce);
    }
    this._applied = [this.layer, this.mask, this.friction, this.bounce];
  }

  /** @internal moves a body standing on a moving one along with it, before the step; true if it moved */
  _carry(): boolean {
    return false;
  }

  /**
   * @internal where this body is (`from`) and where the coming step takes it (`to`), for what stands on it; false when
   * it does not move by itself.
   */
  _stepMotion(_from: Pose, _to: Pose): boolean {
    return false;
  }

  /** @internal */
  _exitTree() {
    if (!this._rb || !this.tree) return;
    this.tree.physics._remove(this);
    this._rb = null;
    this._colliders = [];
    this._shapes = [];
  }

  /** @internal */
  _beforeStep() {}
  /** @internal */
  _afterStep() {}

  /** Moves the physics body to where the node is now (kinematic bodies and areas follow their node). */
  protected _follow() {
    const rb = this._rb!;
    this.matrixWorld.decompose(_v, _q, _s);
    const t = rb.translation();
    const r = rb.rotation();
    if (t.x === _v.x && t.y === _v.y && t.z === _v.z && r.x === _q.x && r.y === _q.y && r.z === _q.z && r.w === _q.w) return;
    rb.setNextKinematicTranslation({ x: _v.x, y: _v.y, z: _v.z });
    rb.setNextKinematicRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
  }

  /** Puts the node where the physics body is. */
  protected _pull() {
    const rb = this._rb!;
    const t = rb.translation();
    const r = rb.rotation();
    _v.set(t.x, t.y, t.z);
    _q.set(r.x, r.y, r.z, r.w);
    const p = this.parent;
    if (p && p.parent) {
      p.updateWorldMatrix(true, false);
      _m.copy(p.matrixWorld).invert();
      _v.applyMatrix4(_m);
      _q.premultiply(new THREE.Quaternion().setFromRotationMatrix(p.matrixWorld).invert());
    }
    this.position.copy(_v);
    this.quaternion.copy(_q);
  }
}

/** A body that does not move (floors, walls). */
export class StaticBody3D extends CollisionObject3D {
  constructor() {
    super();
    this.type = "StaticBody3D";
  }
  protected _bodyDesc() {
    return RAPIER.RigidBodyDesc.fixed();
  }
}
builtin(StaticBody3D);

/**
 * A body moved by code (moving platforms, lifts, doors): set its position or rotation in physicsProcess and it moves
 * there in that tick's physics step. It pushes dynamic bodies, and a CharacterBody3D standing on it moves with it.
 */
export class AnimatableBody3D extends CollisionObject3D {
  /** Where the body was last sent: the node's pose then. */
  private _sentPose = pose();
  private _moving = false;

  constructor() {
    super();
    this.type = "AnimatableBody3D";
  }
  protected _bodyDesc() {
    return RAPIER.RigidBodyDesc.kinematicVelocityBased();
  }
  /** @internal */
  _setup() {
    super._setup();
    this.matrixWorld.decompose(this._sentPose.position, this._sentPose.quaternion, _s);
  }
  /** @internal */
  _stepMotion(from: Pose, to: Pose): boolean {
    this.matrixWorld.decompose(to.position, to.quaternion, _s);
    if (to.position.equals(this._sentPose.position) && to.quaternion.equals(this._sentPose.quaternion)) return false;
    bodyPose(this._rb!, from);
    return true;
  }
  /** @internal */
  _beforeStep() {
    if (!this._stepMotion(_from, _to)) return;
    driveTo(this._rb!, _to, this.tree!.dt);
    this._sentPose.position.copy(_to.position);
    this._sentPose.quaternion.copy(_to.quaternion);
    this._moving = true;
  }
  /** @internal */
  _afterStep() {
    if (!this._moving) return;
    stop(this._rb!);
    this._moving = false;
  }
}
builtin(AnimatableBody3D);

/**
 * A body moved by physics: gravity, impulses, collisions. Set `contactMonitor` to get bodyEntered / bodyExited.
 * Every field can be changed while the game runs and counts from the next physics step: mass, gravityScale,
 * linearDamp, angularDamp, lockRotation, ccd, canSleep and contactMonitor (turned on, it reports what the body
 * touches already). With every shape switched off (`disabled`) it keeps its mass and falls through everything.
 */
export class RigidBody3D extends CollisionObject3D {
  mass = 1;
  gravityScale = 1;
  linearDamp = 0;
  angularDamp = 0;
  /** Keeps it upright: no rotation from collisions. Turning it on stops the body turning. */
  lockRotation = false;
  /** Continuous collision detection, for fast small bodies. */
  ccd = false;
  canSleep = true;
  contactMonitor = false;
  // the vectors behind linearVelocity and angularVelocity (their initializers put those on the body, in this place)
  private _linearVelocity = ownVector(this, RigidBody3D.prototype, "linearVelocity");
  private _angularVelocity = ownVector(this, RigidBody3D.prototype, "angularVelocity");
  private _seen = { p: new THREE.Vector3(), q: new THREE.Quaternion(), lv: new THREE.Vector3(), av: new THREE.Vector3() };
  private _force = new THREE.Vector3();
  private _torque = new THREE.Vector3();
  /** The settings as last given to the physics body; `bare` is the mass it has without colliders. */
  private _given = { gravityScale: 1, linearDamp: 0, angularDamp: 0, lockRotation: false, ccd: false, contactMonitor: false, bare: 0 };

  constructor() {
    super();
    this.type = "RigidBody3D";
  }
  /** m/s. Assigning [x, y, z], { x, y, z } or a Vector3 copies it in. */
  get linearVelocity(): THREE.Vector3 {
    return this._linearVelocity;
  }
  set linearVelocity(v: VectorLike) {
    this._linearVelocity.copy(vec3(v, `${this.name || this.type}.linearVelocity`));
  }
  /** Radians per second about each axis. Assigning [x, y, z], { x, y, z } or a Vector3 copies it in. */
  get angularVelocity(): THREE.Vector3 {
    return this._angularVelocity;
  }
  set angularVelocity(v: VectorLike) {
    this._angularVelocity.copy(vec3(v, `${this.name || this.type}.angularVelocity`));
  }
  protected _bodyDesc() {
    // every body can sleep: canSleep false keeps it awake step by step (Rapier cannot change it on a body that exists)
    const d = RAPIER.RigidBodyDesc.dynamic()
      .setGravityScale(this.gravityScale)
      .setLinearDamping(this.linearDamp)
      .setAngularDamping(this.angularDamp)
      .setCcdEnabled(this.ccd)
      .setLinvel(this.linearVelocity.x, this.linearVelocity.y, this.linearVelocity.z)
      .setAngvel({ x: this.angularVelocity.x, y: this.angularVelocity.y, z: this.angularVelocity.z });
    if (this.lockRotation) d.lockRotations();
    return d;
  }
  // contacts are followed with contactMonitor off too, so turning it on reports what the body touches already
  protected _events() {
    return true;
  }
  protected _colliderMass(count: number) {
    return count ? this.mass / count : undefined;
  }
  /** @internal */
  _setup() {
    super._setup();
    const { gravityScale, linearDamp, angularDamp, lockRotation, ccd, contactMonitor } = this;
    this._given = { gravityScale, linearDamp, angularDamp, lockRotation, ccd, contactMonitor, bare: 0 };
    this._remember();
  }
  /** The settings changed since the last step go to the physics body. */
  private _giveSettings(rb: RAPIER.RigidBody) {
    const g = this._given;
    // its colliders carry its mass; with every shape switched off the body carries it, so gravity and impulses still move it
    const bare = this._colliders.length ? 0 : this.mass;
    if (g.bare !== bare) rb.setAdditionalMass((g.bare = bare), true);
    if (g.gravityScale !== this.gravityScale) {
      rb.setGravityScale((g.gravityScale = this.gravityScale), false);
      // setGravityScale's own wake leaves a sleeping body asleep, so gravity would not move it
      rb.wakeUp();
    }
    if (g.linearDamp !== this.linearDamp) rb.setLinearDamping((g.linearDamp = this.linearDamp));
    if (g.angularDamp !== this.angularDamp) rb.setAngularDamping((g.angularDamp = this.angularDamp));
    if (g.ccd !== this.ccd) rb.enableCcd((g.ccd = this.ccd));
    if (g.lockRotation !== this.lockRotation) {
      rb.lockRotations((g.lockRotation = this.lockRotation), true);
      if (this.lockRotation) this.angularVelocity.set(0, 0, 0);
    }
    if (!this.canSleep) rb.wakeUp();
    if (g.contactMonitor !== this.contactMonitor) {
      g.contactMonitor = this.contactMonitor;
      if (this.contactMonitor) for (const o of this.tree!.physics._touching(this)) if (!(o instanceof Area3D)) this.emit("bodyEntered", o);
    }
  }
  private _remember() {
    this._seen.p.copy(this.position);
    this._seen.q.copy(this.quaternion);
    this._seen.lv.copy(this.linearVelocity);
    this._seen.av.copy(this.angularVelocity);
  }
  /** @internal what a script changed since the last step goes to the body */
  _beforeStep() {
    const rb = this._rb!;
    this._giveSettings(rb);
    if (!this.position.equals(this._seen.p) || !this.quaternion.equals(this._seen.q)) {
      this.matrixWorld.decompose(_v, _q, _s);
      rb.setTranslation({ x: _v.x, y: _v.y, z: _v.z }, true);
      rb.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
    }
    if (!this.linearVelocity.equals(this._seen.lv)) rb.setLinvel(this.linearVelocity, true);
    if (!this.angularVelocity.equals(this._seen.av)) rb.setAngvel(this.angularVelocity, true);
    if (this._force.lengthSq()) rb.addForce(this._force, true);
    if (this._torque.lengthSq()) rb.addTorque(this._torque, true);
  }
  /** @internal */
  _afterStep() {
    const rb = this._rb!;
    if (this._force.lengthSq() || this._torque.lengthSq()) {
      rb.resetForces(false);
      rb.resetTorques(false);
      this._force.set(0, 0, 0);
      this._torque.set(0, 0, 0);
    }
    if (!rb.isSleeping()) {
      this._pull();
      const lv = rb.linvel();
      const av = rb.angvel();
      this.linearVelocity.set(lv.x, lv.y, lv.z);
      this.angularVelocity.set(av.x, av.y, av.z);
    }
    this._remember();
  }
  // the vectors these take are [x, y, z], { x, y, z } or Vector3s
  applyCentralImpulse(impulse: VectorLike) {
    this._rb?.applyImpulse(vec3(impulse, `${this.name || this.type}.applyCentralImpulse`, _i), true);
  }
  /** An impulse at a point in world space. */
  applyImpulse(impulse: VectorLike, at?: VectorLike) {
    if (!at) return this.applyCentralImpulse(impulse);
    const what = `${this.name || this.type}.applyImpulse`;
    this._rb?.applyImpulseAtPoint(vec3(impulse, what, _i), vec3(at, `${what}'s at`, _at), true);
  }
  applyTorqueImpulse(impulse: VectorLike) {
    this._rb?.applyTorqueImpulse(vec3(impulse, `${this.name || this.type}.applyTorqueImpulse`, _i), true);
  }
  /** A force for this tick. */
  applyCentralForce(force: VectorLike) {
    this._force.add(vec3(force, `${this.name || this.type}.applyCentralForce`, _i));
  }
  applyTorque(torque: VectorLike) {
    this._torque.add(vec3(torque, `${this.name || this.type}.applyTorque`, _i));
  }
  get sleeping(): boolean {
    return this._rb?.isSleeping() ?? false;
  }
}
builtin(RigidBody3D);

/** What leaving a moving floor does to a CharacterBody3D's velocity (Godot's platform_on_leave). */
export type PlatformOnLeave = "addVelocity" | "addUpwardVelocity" | "doNothing";
const LEAVE: readonly string[] = ["addVelocity", "addUpwardVelocity", "doNothing"] satisfies PlatformOnLeave[];

/** CharacterBody3D controller settings before any is applied. */
const unapplied = () => ({ up: new THREE.Vector3(NaN, NaN, NaN), angle: NaN, step: NaN, leave: "" });

/** The gap Rapier's character controller keeps between a character and what it touches. */
const OFFSET = 0.02;
/** A contact this close counts as touching (the offset plus a little). */
const TOUCH = OFFSET + 0.01;
/** Godot's FLOOR_ANGLE_THRESHOLD: a floor exactly at floorMaxAngle still counts. */
const ANGLE_SLACK = 0.01;
/** A floor hit on the way ranks below the floor a body stands on where the move ends. */
const ON_THE_WAY = Number.MAX_VALUE;
/** Shapes made of many pieces, where one contact query gives only the nearest piece. */
const COMPOSITE = new Set([RAPIER.ShapeType.TriMesh, RAPIER.ShapeType.HeightField, RAPIER.ShapeType.Compound, RAPIER.ShapeType.Polyline, RAPIER.ShapeType.Voxels]);

/** The radius of a ball around a shape's centre that holds all of it. */
function boundingRadius(s: RAPIER.Shape): number {
  if (s instanceof RAPIER.Ball) return s.radius;
  if (s instanceof RAPIER.Capsule) return s.halfHeight + s.radius;
  if (s instanceof RAPIER.Cylinder) return Math.hypot(s.halfHeight, s.radius);
  if (s instanceof RAPIER.Cuboid) return Math.hypot(s.halfExtents.x, s.halfExtents.y, s.halfExtents.z);
  const v = (s as { vertices?: Float32Array }).vertices;
  let r = 0;
  if (v) for (let i = 0; i < v.length; i += 3) r = Math.max(r, Math.hypot(v[i], v[i + 1], v[i + 2]));
  return r || 1;
}

const vec = (v: RAPIER.Vector) => new THREE.Vector3(v.x, v.y, v.z);

/**
 * A body moved by code with collision response, for players and enemies (Godot's CharacterBody3D): set `velocity`,
 * call `moveAndSlide()`, then ask `isOnFloor()`. Built on Rapier's kinematic character controller.
 *
 * Every moveAndSlide() finds the floor anew, also when standing still: floor is a contact whose normal is within
 * floorMaxAngle of upDirection (steeper ones are wall or ceiling), and a body that was on the floor and is not moving
 * up snaps down onto one up to floorSnapLength below. Standing on a moving body (an AnimatableBody3D, another
 * CharacterBody3D) carries it along in every tick that calls moveAndSlide(), round the turn when it rotates (the
 * position; the facing stays); leaving one adds its velocity (platformOnLeave).
 * Its fields can be changed at any time.
 */
export class CharacterBody3D extends CollisionObject3D {
  // the vectors behind velocity and upDirection (their initializers put those on the body, in this place)
  private _velocity = ownVector(this, CharacterBody3D.prototype, "velocity");
  private _upDirection = ownVector(this, CharacterBody3D.prototype, "upDirection").set(0, 1, 0);
  /** The steepest slope that counts as floor, in radians. */
  floorMaxAngle = Math.PI / 4;
  /** How far down it snaps onto the floor when walking off a step or down a slope (0: off). */
  floorSnapLength = 0.1;
  /** Steps up to this height are climbed (0: off). */
  stepHeight = 0;
  /** On leaving a moving floor: add its velocity, add it without the downward part, or nothing. */
  platformOnLeave: PlatformOnLeave = "addVelocity";
  private _ctrl: RAPIER.KinematicCharacterController | null = null;
  /** The controller's settings as last applied. */
  private _cfg = unapplied();
  private _onFloor = false;
  private _onWall = false;
  private _onCeiling = false;
  private _floorNormal = new THREE.Vector3(0, 1, 0);
  private _floorBody: CollisionObject3D | null = null;
  /** The moving body it stands on, carried along in the coming step. */
  private _platform: CollisionObject3D | null = null;
  /** The moving body it just left, carried along once more in the coming step. */
  private _left: CollisionObject3D | null = null;
  private _platformVelocity = new THREE.Vector3();
  /** moveAndSlide() ran since the last physics step: only then does the step carry it. */
  private _slid = false;
  private _collisions: SlideCollision[] = [];
  /** Where the engine last put the node (world): anything else means a script moved it. */
  private _placed = new THREE.Vector3();
  /** Where the body was last sent (world). */
  private _sent = new THREE.Vector3();
  private _moving = false;
  private _probe: RAPIER.Ball | null = null;
  /** How much free top a step needs to be climbed. */
  private _stepWidth = 0.05;

  constructor() {
    super();
    this.type = "CharacterBody3D";
  }
  /** m/s: what moveAndSlide() moves it by. Assigning [x, y, z], { x, y, z } or a Vector3 copies it in. */
  get velocity(): THREE.Vector3 {
    return this._velocity;
  }
  set velocity(v: VectorLike) {
    this._velocity.copy(vec3(v, `${this.name || this.type}.velocity`));
  }
  /** Which way is up: floor, wall and ceiling are told apart by it. Assigning [x, y, z], { x, y, z } or a Vector3 copies it in. */
  get upDirection(): THREE.Vector3 {
    return this._upDirection;
  }
  set upDirection(v: VectorLike) {
    this._upDirection.copy(vec3(v, `${this.name || this.type}.upDirection`));
  }
  protected _bodyDesc() {
    return RAPIER.RigidBodyDesc.kinematicVelocityBased();
  }
  /** @internal */
  _setup() {
    super._setup();
    const c = this.tree!.physics.world.createCharacterController(OFFSET);
    c.setSlideEnabled(true);
    c.disableSnapToGround(); // the floor snap is done here, Godot's way
    this._ctrl = c;
    this._cfg = unapplied(); // a new controller has none of the settings yet
    this._placed.setFromMatrixPosition(this.matrixWorld);
    this._sent.copy(this._placed);
  }
  /** @internal its collider was made, or made again because its shape changed: the floor probe and the step width follow it */
  protected _collidersChanged() {
    this._probe = null;
    this._stepWidth = 0.05;
    this._cfg.step = NaN; // the step setting goes to the controller again, with the new width
    const col = this._colliders[0];
    if (!col) return;
    this._probe = new RAPIER.Ball(boundingRadius(col.shape) + TOUCH);
    // Rapier's autostep looks this far past the step's edge for the floor on top; a round bottom there still touches
    // the edge, steeper than a floor, unless it looks far enough. It also needs this much room before the next riser.
    // Half the radius serves both on common stairs.
    const s = col.shape;
    if (s instanceof RAPIER.Capsule || s instanceof RAPIER.Ball) this._stepWidth = s.radius / 2;
  }
  /** @internal */
  _exitTree() {
    if (this._ctrl && this.tree) this.tree.physics.world.removeCharacterController(this._ctrl);
    this._ctrl = null;
    this._platform = null;
    this._left = null;
    this._platformVelocity.set(0, 0, 0);
    this._floorBody = null;
    super._exitTree();
  }

  /** Applies the controller settings that changed since the last move (and checks platformOnLeave). */
  private _configure(c: RAPIER.KinematicCharacterController) {
    const k = this._cfg;
    if (k.leave !== this.platformOnLeave) {
      if (!LEAVE.includes(this.platformOnLeave)) {
        throw new Error(`${this.name || "CharacterBody3D"}: platformOnLeave is "${this.platformOnLeave}"; it takes ${LEAVE.map((s) => `"${s}"`).join(", ")}`);
      }
      k.leave = this.platformOnLeave;
    }
    if (!k.up.equals(this.upDirection)) {
      const u = _v.copy(this.upDirection).normalize();
      c.setUp({ x: u.x, y: u.y, z: u.z });
      k.up.copy(this.upDirection);
    }
    if (k.angle !== this.floorMaxAngle) {
      // the same angle that decides floor or wall below, so what the controller climbs is floor
      c.setMaxSlopeClimbAngle(this.floorMaxAngle + ANGLE_SLACK);
      c.setMinSlopeSlideAngle(this.floorMaxAngle + ANGLE_SLACK);
      k.angle = this.floorMaxAngle;
    }
    if (k.step !== this.stepHeight) {
      if (this.stepHeight > 0) c.enableAutostep(this.stepHeight, this._stepWidth, false);
      else c.disableAutostep();
      k.step = this.stepHeight;
    }
  }

  /**
   * Moves by velocity × dt, sliding along what it hits. Afterwards isOnFloor(), isOnWall() and isOnCeiling() describe
   * the move, and velocity loses the parts that pushed into the floor, the ceiling or a wall. Returns true if it hit
   * or touches something. With every shape switched off (`disabled`) it moves by velocity through everything.
   */
  moveAndSlide(): boolean {
    const tree = this.tree;
    const rb = this._rb;
    const col = this._colliders[0];
    const ctrl = this._ctrl;
    if (!tree || !rb || !ctrl) throw new Error(`${this.name || "CharacterBody3D"}: moveAndSlide() works once the body is in the tree (in physicsProcess)`);
    const phys = tree.physics;
    this._configure(ctrl);
    this.updateWorldMatrix(true, false);
    const start = new THREE.Vector3().setFromMatrixPosition(this.matrixWorld);
    if (start.distanceToSquared(this._placed) > 1e-18) {
      // The script moved the node itself (a respawn): the body jumps there.
      rb.setTranslation({ x: start.x, y: start.y, z: start.z }, true);
      phys.world.propagateModifiedBodyPositionsToColliders();
      this._sent.copy(start);
    }
    const dt = tree.dt;
    const up = new THREE.Vector3().copy(this.upDirection).normalize();
    const wasOnFloor = this._onFloor;
    const movingUp = this.velocity.dot(up) > 0;
    this._onFloor = false;
    this._onWall = false;
    this._onCeiling = false;
    this._floorNormal.copy(up);
    this._floorBody = null;
    this._collisions = [];
    // Every shape switched off: it moves by velocity, through everything, and touches nothing.
    if (!col) return this._endMove(start.addScaledVector(this.velocity, dt), up);
    // Characters standing on this one ride it (the step carries them); they do not block its move.
    const solid = (c: RAPIER.Collider) => {
      const o = phys.ownerOf(c);
      return o !== this && !(o instanceof CharacterBody3D && o._platform === this);
    };
    const filter = groups(0xffff, this.mask);
    ctrl.computeColliderMovement(col, { x: this.velocity.x * dt, y: this.velocity.y * dt, z: this.velocity.z * dt }, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, filter, solid);
    const m = ctrl.computedMovement();
    const end = start.clone().add(new THREE.Vector3(m.x, m.y, m.z));

    const cosFloor = Math.cos(this.floorMaxAngle + ANGLE_SLACK);
    let floorGap = Infinity;
    const floor = (n: THREE.Vector3, body: CollisionObject3D | null, gap: number) => {
      this._onFloor = true;
      if (gap >= floorGap) return;
      floorGap = gap;
      this._floorNormal.copy(n);
      this._floorBody = body;
    };

    // What it hit on the way.
    for (let i = 0; i < ctrl.numComputedCollisions(); i++) {
      const c = ctrl.computedCollision(i);
      if (!c) continue;
      const n = vec(c.normal1);
      const body = phys.ownerOf(c.collider);
      this._collisions.push({ collider: body, normal: n, position: vec(c.witness1) });
      const d = n.dot(up);
      if (d >= cosFloor) floor(n, body, ON_THE_WAY);
      else if (-d >= cosFloor) this._onCeiling = true;
      else {
        this._onWall = true;
        const across = n.clone().addScaledVector(up, -d);
        if (across.lengthSq() > 1e-12) {
          across.normalize();
          const into = this.velocity.dot(across);
          if (into < 0) this.velocity.addScaledVector(across, -into);
        }
      }
    }

    // What it stands on where it ended: floor contacts only (a steep corner it touches is not floor).
    const at = col.translation();
    const pos = { x: at.x + m.x, y: at.y + m.y, z: at.z + m.z };
    const rot = col.rotation();
    const down = { x: -up.x, y: -up.y, z: -up.z };
    const standOn = (other: RAPIER.Collider, n: THREE.Vector3, point: RAPIER.Vector, gap: number) => {
      const body = phys.ownerOf(other);
      if (!this._collisions.some((s) => s.collider === body)) this._collisions.push({ collider: body, normal: n, position: vec(point) });
      floor(n, body, gap);
    };
    if (!movingUp && this._probe) {
      // One contact per collider; for a one-piece level (a trimesh) that can be a wall's, so look down at those after.
      const pieces = new Set<number>();
      phys.world.intersectionsWithShape(
        pos,
        rot,
        this._probe,
        (other) => {
          const ct = other.contactShape(col.shape, pos, rot, TOUCH);
          if (!ct) return true;
          const n = vec(ct.normal1);
          if (n.dot(up) >= cosFloor) standOn(other, n, ct.point1, ct.distance);
          else if (COMPOSITE.has(other.shapeType())) pieces.add(other.handle);
          return true;
        },
        RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
        filter,
        col,
        undefined,
        solid,
      );
      if (pieces.size) {
        const hit = phys.world.castShape(pos, rot, down, col.shape, 0, TOUCH, false, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, filter, col, undefined, (c) => pieces.has(c.handle));
        const n = hit && vec(hit.normal1);
        if (hit && n && n.dot(up) >= cosFloor) standOn(hit.collider, n, hit.witness1, hit.time_of_impact);
      }
    }

    // Snap down onto a floor below when it was on one and is not moving up (Godot's floor_snap_length).
    if (!this._onFloor && wasOnFloor && !movingUp && this.floorSnapLength > 0) {
      const hit = phys.world.castShape(pos, rot, down, col.shape, OFFSET, this.floorSnapLength, false, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, filter, col, undefined, solid);
      if (hit) {
        const n = vec(hit.normal1);
        if (n.dot(up) >= cosFloor) {
          end.addScaledVector(up, -hit.time_of_impact);
          const body = phys.ownerOf(hit.collider);
          this._collisions.push({ collider: body, normal: n, position: vec(hit.witness1) });
          floor(n, body, OFFSET);
        }
      }
    }

    return this._endMove(end, up);
  }

  /** Puts the node where the move ended, and takes off the velocity into the floor or the ceiling it ended on. */
  private _endMove(end: THREE.Vector3, up: THREE.Vector3): boolean {
    this.globalPosition = end;
    this._placed.copy(end);

    const vUp = this.velocity.dot(up);
    if ((this._onFloor && vUp < 0) || (this._onCeiling && vUp > 0)) this.velocity.addScaledVector(up, -vUp);

    // Moving floors: stand on one and the physics step carries the body with it; leave one and keep its velocity.
    // The step that follows the leaving move still carries it, as Godot moves it with the floor before that move.
    const fb = this._floorBody;
    const platform = fb instanceof AnimatableBody3D || fb instanceof CharacterBody3D ? fb : null;
    const prev = this._platform;
    if (prev && !this._onFloor && !this._onWall) {
      if (this.platformOnLeave !== "doNothing") {
        const v = this._platformVelocity.clone();
        const vu = v.dot(up);
        if (this.platformOnLeave === "addUpwardVelocity" && vu < 0) v.addScaledVector(up, -vu);
        this.velocity.add(v);
      }
      this._left = prev;
    }
    if (platform !== prev) this._platformVelocity.set(0, 0, 0);
    this._platform = platform;
    this._slid = true;
    return this._collisions.length > 0;
  }

  /**
   * @internal moves with the floor it stands on (or has just left), in the step that moves the floor; only after a
   * moveAndSlide(), as in Godot, so a body that stopped moving itself stays where it is
   */
  _carry(): boolean {
    const slid = this._slid;
    const left = this._left;
    this._slid = false;
    this._left = null;
    const pf = this._platform ?? left;
    const rb = this._rb;
    const col = this._colliders[0];
    if (!pf || !rb || !col || !this.tree) return false;
    if (!slid || !pf.tree || !pf._rb || related(this, pf)) {
      this._platform = null;
      this._platformVelocity.set(0, 0, 0);
      return false;
    }
    if (!pf._stepMotion(_from, _to)) {
      this._platformVelocity.set(0, 0, 0);
      return false;
    }
    this.updateWorldMatrix(true, false);
    const p = new THREE.Vector3().setFromMatrixPosition(this.matrixWorld);
    // the point p turns and moves with the floor
    const dq = _dq.copy(_to.quaternion).multiply(_qi.copy(_from.quaternion).invert());
    const delta = p.clone().sub(_from.position).applyQuaternion(dq).add(_to.position).sub(p);
    if (pf === this._platform) this._platformVelocity.copy(delta).divideScalar(this.tree.dt);
    const len = delta.length();
    if (len < 1e-12) return false;
    // Walls and other bodies that do not move by themselves stop it; the floor, characters and dynamic bodies do not.
    const phys = this.tree.physics;
    const t = rb.translation();
    const c = col.translation();
    const dir = delta.divideScalar(len);
    const hit = phys.world.castShape(
      { x: c.x + p.x - t.x, y: c.y + p.y - t.y, z: c.z + p.z - t.z },
      col.rotation(),
      { x: dir.x, y: dir.y, z: dir.z },
      col.shape,
      OFFSET,
      len,
      false,
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS | RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC,
      groups(0xffff, this.mask),
      col,
      undefined,
      (o) => {
        const owner = phys.ownerOf(o);
        return owner !== this && owner !== pf && !(owner instanceof CharacterBody3D);
      },
    );
    const moved = dir.multiplyScalar(hit ? Math.max(0, hit.time_of_impact) : len);
    this.globalPosition = p.add(moved);
    this._placed.add(moved);
    return true;
  }

  /** @internal */
  _stepMotion(from: Pose, to: Pose): boolean {
    this.updateWorldMatrix(true, false);
    to.position.setFromMatrixPosition(this.matrixWorld);
    if (to.position.distanceToSquared(this._sent) <= 1e-18) return false;
    bodyPose(this._rb!, from);
    to.quaternion.copy(from.quaternion);
    return true;
  }

  /**
   * @internal the body moves by velocity to where moveAndSlide and the floor put the node, so the solver sees the
   * motion; what a script moved the node by after that is a teleport
   */
  _beforeStep() {
    const rb = this._rb!;
    this.updateWorldMatrix(true, false);
    const p = new THREE.Vector3().setFromMatrixPosition(this.matrixWorld);
    if (p.distanceToSquared(this._sent) <= 1e-18) return;
    const from = this._sent;
    if (p.distanceToSquared(this._placed) > 1e-18) {
      from.add(p).sub(this._placed);
      rb.setTranslation({ x: from.x, y: from.y, z: from.z }, true);
      this._placed.copy(p);
    }
    if (from.distanceToSquared(p) > 1e-18) {
      bodyPose(rb, _to);
      _to.position.copy(p);
      driveTo(rb, _to, this.tree!.dt);
      this._moving = true;
    }
    this._sent.copy(p);
  }
  /** @internal */
  _afterStep() {
    if (!this._moving) return;
    stop(this._rb!);
    this._moving = false;
  }

  isOnFloor() {
    return this._onFloor;
  }
  isOnWall() {
    return this._onWall;
  }
  isOnCeiling() {
    return this._onCeiling;
  }
  /** The floor's normal (upDirection when not on the floor). */
  getFloorNormal() {
    return this._floorNormal.clone();
  }
  /** The body it stands on (null in the air). */
  getFloorCollider(): CollisionObject3D | null {
    return this._onFloor && this._floorBody?.tree ? this._floorBody : null;
  }
  /** The velocity of the floor where the body stands, m/s, from the last physics step (zero on still ground). */
  getPlatformVelocity() {
    return this._platformVelocity.clone();
  }
  getSlideCollisionCount() {
    return this._collisions.length;
  }
  getSlideCollision(i: number): SlideCollision {
    return this._collisions[i];
  }
}
builtin(CharacterBody3D);

/**
 * A region that reports what enters and leaves it: `bodyEntered(body)`, `bodyExited(body)`, `areaEntered(area)`,
 * `areaExited(area)`. It follows its node, so it can ride on a player. It does not report the body it belongs to.
 */
export class Area3D extends CollisionObject3D {
  /** @internal */
  _bodies = new Set<CollisionObject3D>();
  /** @internal */
  _areas = new Set<Area3D>();

  constructor() {
    super();
    this.type = "Area3D";
  }
  protected _bodyDesc() {
    return RAPIER.RigidBodyDesc.kinematicPositionBased();
  }
  protected _sensor() {
    return true;
  }
  protected _events() {
    return true;
  }
  /** @internal */
  _beforeStep() {
    this._follow();
  }
  /** @internal */
  _exitTree() {
    super._exitTree();
    this._bodies.clear();
    this._areas.clear();
  }
  getOverlappingBodies(): CollisionObject3D[] {
    return [...this._bodies];
  }
  getOverlappingAreas(): Area3D[] {
    return [...this._areas];
  }
  overlapsBody(body: CollisionObject3D) {
    return this._bodies.has(body);
  }
}
builtin(Area3D);

/** A ray from the node to `targetPosition` (in the node's space), checked when asked, once per tick. */
export class RayCast3D extends Node3D {
  // the vector behind targetPosition (its initializer puts targetPosition on the node, in this place)
  private _targetPosition = ownVector(this, RayCast3D.prototype, "targetPosition").set(0, -1, 0);
  enabled = true;
  /** The layers it hits (all by default). */
  mask = 0xffff;
  /** Ignores the body this ray belongs to. */
  excludeParent = true;
  collideWithAreas = false;
  private _castTick = -1;
  private _result: RayHit | null = null;

  constructor() {
    super();
    this.type = "RayCast3D";
  }
  /** Where the ray ends, in the node's space. Assigning [x, y, z], { x, y, z } or a Vector3 copies it in. */
  get targetPosition(): THREE.Vector3 {
    return this._targetPosition;
  }
  set targetPosition(v: VectorLike) {
    this._targetPosition.copy(vec3(v, `${this.name || this.type}.targetPosition`));
  }

  /** Casts now, even if it was cast this tick. */
  forceRaycastUpdate() {
    const tree = this.tree;
    this._result = null;
    if (!tree || !this.enabled) return;
    this.updateWorldMatrix(true, false);
    const from = new THREE.Vector3().setFromMatrixPosition(this.matrixWorld);
    const to = this.targetPosition.clone().applyMatrix4(this.matrixWorld);
    const exclude: CollisionObject3D[] = [];
    if (this.excludeParent) for (let p = this.parent; p; p = p.parent) if (p instanceof CollisionObject3D) exclude.push(p);
    this._result = tree.physics.raycast(from, to, { mask: this.mask, exclude, areas: this.collideWithAreas });
    this._castTick = tree.tick;
  }
  private _fresh() {
    if (this.tree && this._castTick !== this.tree.tick) this.forceRaycastUpdate();
    return this._result;
  }
  isColliding() {
    return this._fresh() !== null;
  }
  getCollider() {
    return this._fresh()?.node ?? null;
  }
  getCollisionPoint() {
    return this._fresh()?.point.clone() ?? null;
  }
  getCollisionNormal() {
    return this._fresh()?.normal.clone() ?? null;
  }
  getCollisionDistance() {
    return this._fresh()?.distance ?? Infinity;
  }
}
builtin(RayCast3D);
