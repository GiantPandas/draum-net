import { InstancedMesh2 } from "@three.ez/instanced-mesh";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { declareAsset, type LoadedAsset } from "./assets.js";
import { builtin, Node3D, vec3, type Props, type VectorLike } from "./node.js";
import { markPart } from "./parts.js";
import { declareMaterialShaders, materialShaders, shaderFor, warnUnmatched, type MaterialShaders, type ShaderUse } from "./shaders.js";

const _w = new THREE.Vector3();

/** The per-instance arrays, made when the node enters the tree (count long, or count × 3), with what they hold. */
const ARRAYS = {
  positions: [Float32Array, "position (x, y, z per instance)"],
  rotations: [Float32Array, "rotation (Euler x, y, z in radians per instance)"],
  scales: [Float32Array, "scale (x, y, z per instance)"],
  colors: [Float32Array, "tint (r, g, b per instance)"],
  active: [Uint8Array, "shown flag (1 shown, 0 hidden)"],
  clip: [Int16Array, "clip index"],
  time: [Float32Array, "clip time"],
  speed: [Float32Array, "clip speed"],
} as const;

/**
 * Many copies of one skap asset, drawn with one draw call per material of the asset (Godot's MultiMeshInstance3D),
 * for crowds, swarms, foliage and projectiles. Its data lives in typed arrays a script loops over and writes:
 *
 *   positions, rotations (Euler XYZ, radians), scales: 3 floats per instance (scales 1, 1, 1 at first)
 *   colors: 3 floats per instance (a tint multiplied into the asset's colours; 1, 1, 1 at first)
 *   active: 1 byte per instance (0 hides it; all 1 at first)
 *   for skinned assets: clip (index into `clips`, −1 for the rest pose), time (seconds into the clip) and speed
 *   (how fast time runs, 1 at first: 2 is double speed, 0 holds the frame, −1 plays it backwards)
 *
 * Every array is read again each frame (transforms, active, colors, clip and time) or tick (time advances by
 * speed × dt), so writing an element is all it takes. The arrays are made when the node enters the tree, `count`
 * long; `count` cannot change afterwards. Instances are culled one by one against the camera. They have no physics
 * and no signals: use SpatialGrid for neighbours and plain nodes for the few things that need bodies.
 *
 * `materials` draws parts with shader assets, as for Asset: `{ steel: { shader: 'shaders/glow.shader.js' } }`.
 */
export class MultiMesh3D extends Node3D {
  src = "";
  params: Record<string, unknown> = {};
  /** Shader assets for the asset's materials, by part name, material name or '*'. */
  materials: MaterialShaders = {};
  /** How many instances (the arrays' length). Read when the node enters the tree. */
  count = 100;
  shadows = true;
  /** Cull instances outside the camera one by one. */
  cull = true;
  /** How many frames per second skinned clips are sampled at (instances on the same frame share one pose). */
  fps = 30;
  positions = new Float32Array(0);
  rotations = new Float32Array(0);
  scales = new Float32Array(0);
  colors = new Float32Array(0);
  active = new Uint8Array(0);
  clip = new Int16Array(0);
  time = new Float32Array(0);
  speed = new Float32Array(0);
  status: "ok" | "warn" | "broken" = "broken";
  /** The asset's clip names (the indices `clip` uses). */
  clips: string[] = [];
  /** Each clip's length in seconds, by clip index. */
  durations: number[] = [];
  /** Whether each clip loops (time wraps) or holds its last frame, by clip index. */
  loops: boolean[] = [];
  private _meshes: InstancedMesh2[] = [];
  /** Each instanced mesh's own material and the shaders for it, to build them again. */
  private _shading: { im: InstancedMesh2; base: THREE.Material | THREE.Material[]; uses: ShaderUse | null | (ShaderUse | null)[] }[] = [];
  private _loaded: LoadedAsset | null = null;
  private _puppet: THREE.Object3D | null = null;
  private _rest: { o: THREE.Object3D; p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }[] = [];
  /** The colours the GPU has, to upload only the ones that changed. */
  private _uploaded = new Float32Array(0);
  private _skinned = false;

  constructor() {
    super();
    this.type = "MultiMesh3D";
  }

  static declare(props: Props) {
    declareAsset(props.src, props.params);
    declareMaterialShaders(materialShaders(props.materials, this.name));
  }

  /** Instances drawn last frame (after culling), summed over the asset's meshes. */
  get drawn(): number {
    let n = 0;
    for (const m of this._meshes) n = Math.max(n, m.count);
    return n;
  }

  /** @internal */
  _enterTree() {
    if (this._meshes.length) return;
    const where = `${this._at ? this._at + ": " : ""}${this.constructor.name}`;
    const n = this.count;
    if (!Number.isInteger(n) || n < 0) throw new Error(`${where}.count must be a whole number of instances, got ${n}`);
    // a script field (or prop) with one of these names would be overwritten here without a word
    for (const [k, [Type, what]] of Object.entries(ARRAYS)) {
      const v = (this as unknown as Record<string, unknown>)[k];
      if (!(v instanceof Type) || v.length !== 0) {
        throw new Error(`${where}.${k} is MultiMesh3D's per-instance ${what}, a ${Type.name} it makes from count: give your field another name`);
      }
    }
    this.positions = new Float32Array(n * 3);
    this.rotations = new Float32Array(n * 3);
    this.scales = new Float32Array(n * 3).fill(1);
    this.colors = new Float32Array(n * 3).fill(1);
    this.active = new Uint8Array(n).fill(1);
    this.clip = new Int16Array(n).fill(-1);
    this.time = new Float32Array(n);
    this.speed = new Float32Array(n).fill(1);
    this.build();
  }

  /** @internal the asset changed (the dev page): new meshes, the same instances */
  _swap() {
    for (const im of this._meshes) {
      im.removeFromParent();
      im.dispose();
    }
    this._meshes = [];
    this._shading = [];
    this._rest = [];
    const clipNames = this.clips;
    this.build();
    // clip indices follow the names
    if (clipNames.join() !== this.clips.join()) {
      for (let i = 0; i < this.count; i++) if (this.clip[i] >= 0) this.clip[i] = this.clips.indexOf(clipNames[this.clip[i]]);
    }
  }

  private build() {
    const n = this.count;
    this._skinned = false;
    const a = this.tree!.host.assets.get(this.src, this.params);
    this._loaded = a;
    this.status = a.status;
    this.clips = a.clipNames;
    this.durations = this.clips.map((c) => a.clipDefs[c]?.duration ?? 1);
    this.loops = this.clips.map((c) => a.clipDefs[c]?.loop === true);
    const { root } = a.instance();
    this._puppet = root;
    root.updateMatrixWorld(true);
    root.traverse((o) => this._rest.push({ o, p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() }));
    const renderer = this.tree!.host.renderer;
    const shaders = a.status === "broken" ? {} : materialShaders(this.materials, `${this._at ? this._at + ": " : ""}${this.constructor.name}`);
    // One instanced mesh per material (and skeleton, and shader): the asset's parts that look alike are merged, so a
    // crowd of a 30-part character draws in a few calls instead of thirty.
    const groups = new Map<
      string,
      { material: THREE.Material | THREE.Material[]; skeleton: THREE.Skeleton | null; geos: THREE.BufferGeometry[]; names: string[]; uses: ShaderUse | null | (ShaderUse | null)[] }
    >();
    const names = new Set<string>();
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || (o as THREE.Sprite).isSprite) return;
      const skinnedMesh = (o as THREE.SkinnedMesh).isSkinnedMesh ? (o as THREE.SkinnedMesh) : null;
      const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      // into the space the instance's bones (skinned) or the asset's root (rigid) work in
      geo.applyMatrix4(skinnedMesh ? skinnedMesh.bindMatrix : mesh.matrixWorld);
      const material = mesh.material;
      names.add(mesh.name);
      for (const m of [material].flat()) names.add(m.name);
      const uses = Array.isArray(material) ? material.map((m) => shaderFor(shaders, mesh.name, m.name)) : shaderFor(shaders, mesh.name, material.name);
      const key = Array.isArray(material)
        ? `mesh:${mesh.uuid}`
        : [materialKey(material), skinnedMesh ? skeletonKey(skinnedMesh.skeleton) : "rigid", attributesKey(geo), JSON.stringify(uses)].join("|");
      const g = groups.get(key);
      if (g) {
        g.geos.push(geo);
        g.names.push(mesh.name);
      } else groups.set(key, { material, skeleton: skinnedMesh?.skeleton ?? null, geos: [geo], names: [mesh.name], uses });
    });
    warnUnmatched(shaders, names, this.src, this);
    for (const g of groups.values()) {
      const geo = g.geos.length === 1 ? g.geos[0] : mergeGeometries(g.geos, false);
      if (!geo) throw new Error(`MultiMesh3D ${this.src}: cannot merge ${g.names.join(", ")}`);
      const im = new InstancedMesh2(geo, this.shaded(g.material, g.uses), { capacity: n, renderer: renderer ?? undefined });
      this._shading.push({ im, base: g.material, uses: g.uses });
      im.name = `${g.names.length === 1 ? g.names[0] || "mesh" : `${g.names.length} parts`}-instances`;
      im.castShadow = this.shadows;
      im.receiveShadow = this.shadows;
      im.perObjectFrustumCulled = this.cull;
      if (g.skeleton) {
        im.initSkeleton(g.skeleton, false);
        // bones are posed in the asset's own space; the instance and node transforms come after
        im.bindMode = THREE.DetachedBindMode;
        this._skinned = true;
      }
      im.addInstances(n, () => undefined);
      this._meshes.push(im);
      markPart(im);
      this.add(im);
    }
    // new meshes have no colours yet: every one uploads on the next frame
    this._uploaded = new Float32Array(n * 3).fill(NaN);
    if (this._skinned && !this._ticking) {
      this.tree!._ticks(this, true);
      this._ticking = true;
    }
  }
  private _ticking = false;

  /** The material to draw a part with: its shader built on its own material, or that material. */
  private shaded(base: THREE.Material | THREE.Material[], uses: ShaderUse | null | (ShaderUse | null)[]): THREE.Material | THREE.Material[] {
    const lib = this.tree!.host.shaders;
    const one = (m: THREE.Material, u: ShaderUse | null) => (u ? lib.material(u.shader, u.params ?? {}, m, this) : m);
    return Array.isArray(base) ? base.map((m, i) => one(m, (uses as (ShaderUse | null)[])[i])) : one(base, uses as ShaderUse | null);
  }

  /** @internal for the dev page: a shader file changed */
  _usesShader(path: string) {
    return Object.values(materialShaders(this.materials, this.constructor.name)).some((u) => u.shader === path);
  }
  /** @internal builds the shaders again */
  _applyShaders() {
    for (const s of this._shading) s.im.material = this.shaded(s.base, s.uses);
  }

  /** @internal skinned clips advance with game time, each instance at its own speed */
  _tick(dt: number) {
    if (!this._skinned) return;
    const { clip, time, speed, durations, loops } = this;
    for (let i = 0; i < this.count; i++) {
      const c = clip[i];
      if (c < 0) continue;
      let t = time[i] + dt * speed[i];
      const d = durations[c];
      if (t > d) t = loops[c] ? t % d : d;
      else if (t < 0) t = loops[c] ? (t % d) + d : 0;
      time[i] = t;
    }
  }

  /** Puts instance i in a clip (by name), from time 0 or the time given. Its speed stays as it is. */
  play(i: number, name: string, t = 0) {
    const c = this.clips.indexOf(name);
    if (c < 0) throw new Error(`asset ${this.src} has no clip "${name}" (clips: ${this.clips.join(", ") || "none"})`);
    this.clip[i] = c;
    this.time[i] = t;
  }

  /**
   * Sets an instance's position, rotation (Euler XYZ, radians), scale (a number or x, y, z) and tint; each optional.
   * Position, rotation and scale are [x, y, z], { x, y, z } (a Vector3, an Euler, a node's position) or a typed array
   * of three; the tint is [r, g, b].
   */
  set(
    i: number,
    o: { position?: VectorLike | ArrayLike<number>; rotation?: VectorLike | THREE.Euler | ArrayLike<number>; scale?: number | VectorLike | ArrayLike<number>; color?: ArrayLike<number> },
  ) {
    if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error("MultiMesh3D.set(i, { position, rotation, scale, color })");
    if (!(i >= 0 && i < this.count)) throw new Error(`MultiMesh3D.set: instance ${i} is out of range (count ${this.count})`);
    const k = i * 3;
    const put = (a: Float32Array, x: number, y: number, z: number, what: string, got: () => string) => {
      if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) throw new Error(`MultiMesh3D.set: ${what} needs three finite numbers, got ${got()}`);
      a[k] = x;
      a[k + 1] = y;
      a[k + 2] = z;
    };
    const vector = (a: Float32Array, v: unknown, what: string) => {
      const w = ArrayBuffer.isView(v) && (v as Float32Array).length === 3 ? _w.fromArray(v as Float32Array) : vec3(v, `MultiMesh3D.set: ${what}`, _w);
      put(a, w.x, w.y, w.z, what, () => `${w.x}, ${w.y}, ${w.z}`);
    };
    if (o.position) vector(this.positions, o.position, "position");
    if (o.rotation) vector(this.rotations, o.rotation, "rotation");
    if (typeof o.scale === "number") put(this.scales, o.scale, o.scale, o.scale, "scale", () => String(o.scale));
    else if (o.scale !== undefined) vector(this.scales, o.scale, "scale");
    const c = o.color;
    if (c) put(this.colors, c[0], c[1], c[2], "color", () => JSON.stringify(Array.from(c as number[])));
  }

  private _m = new THREE.Matrix4();
  private _q = new THREE.Quaternion();
  private _e = new THREE.Euler();
  private _v = new THREE.Vector3();
  private _s = new THREE.Vector3();
  private _c = new THREE.Color();

  /** @internal uploads every instance's transform before the frame renders */
  _preRender() {
    const { positions: P, rotations: R, scales: S, active, _meshes: meshes } = this;
    const n = this.count;
    for (let i = 0; i < n; i++) {
      const on = active[i] !== 0;
      for (const im of meshes) im.setVisibilityAt(i, on);
      if (!on) continue;
      const k = i * 3;
      this._e.set(R[k], R[k + 1], R[k + 2]);
      this._q.setFromEuler(this._e);
      this._m.compose(this._v.set(P[k], P[k + 1], P[k + 2]), this._q, this._s.set(S[k], S[k + 1], S[k + 2]));
      for (const im of meshes) im.setMatrixAt(i, this._m);
    }
    // colours rarely change: compare with what was uploaded and send only the instances that differ
    const C = this.colors;
    const U = this._uploaded;
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      const r = C[k], g = C[k + 1], b = C[k + 2];
      if (r === U[k] && g === U[k + 1] && b === U[k + 2]) continue;
      U[k] = r;
      U[k + 1] = g;
      U[k + 2] = b;
      this._c.setRGB(r, g, b);
      for (const im of meshes) im.setColorAt(i, this._c);
    }
    if (this._skinned) this.uploadBones();
  }

  /** Poses the puppet once per (clip, frame) in use and gives those bones to every instance on that frame. */
  private uploadBones() {
    const groups = new Map<number, number[]>();
    const frameKey = (c: number, t: number) => (c < 0 ? -1 : c * 100000 + Math.round(t * this.fps));
    for (let i = 0; i < this.count; i++) {
      if (!this.active[i]) continue;
      const key = frameKey(this.clip[i], this.time[i]);
      const list = groups.get(key);
      if (list) list.push(i);
      else groups.set(key, [i]);
    }
    const puppet = this._puppet!;
    const defs = this._loaded!.clipDefs;
    const values = this._loaded!.values;
    for (const [key, ids] of groups) {
      for (const r of this._rest) {
        r.o.position.copy(r.p);
        r.o.quaternion.copy(r.q);
        r.o.scale.copy(r.s);
      }
      if (key >= 0) {
        const c = Math.floor(key / 100000);
        const def = defs[this.clips[c]];
        def?.animate(puppet, (key % 100000) / this.fps, values);
      }
      puppet.updateMatrixWorld(true);
      for (const im of this._meshes) {
        if (!im.skeleton) continue;
        const stride = im.skeleton.bones.length * 16;
        const data = (im.boneTexture as unknown as { _data: Float32Array })._data;
        im.setBonesAt(ids[0], false);
        const from = ids[0] * stride;
        for (let j = 1; j < ids.length; j++) {
          data.copyWithin(ids[j] * stride, from, from + stride);
          im.boneTexture.enqueueUpdate(ids[j]);
        }
      }
    }
  }

  /** The instance under a ray (the dev page's picking), or −1. */
  pick(ray: THREE.Raycaster): number {
    const hits: THREE.Intersection[] = [];
    for (const im of this._meshes) im.raycast(ray, hits);
    hits.sort((a, b) => a.distance - b.distance);
    return hits.length ? ((hits[0] as THREE.Intersection & { instanceId?: number }).instanceId ?? -1) : -1;
  }

  /** One instance's data, for the inspector and traces. */
  instance(i: number) {
    const k = i * 3;
    const r = (a: Float32Array) => [a[k], a[k + 1], a[k + 2]].map((x) => Math.round(x * 1000) / 1000);
    return {
      index: i,
      active: this.active[i] === 1,
      position: r(this.positions),
      rotation: r(this.rotations),
      scale: r(this.scales),
      color: r(this.colors),
      ...(this._skinned
        ? { clip: this.clip[i] >= 0 ? this.clips[this.clip[i]] : null, time: Math.round(this.time[i] * 1000) / 1000, speed: Math.round(this.speed[i] * 1000) / 1000 }
        : {}),
    };
  }

  /** How many instances are active. */
  activeCount(): number {
    let n = 0;
    for (let i = 0; i < this.count; i++) n += this.active[i];
    return n;
  }
}
builtin(MultiMesh3D);

/**
 * A uniform grid over X and Z for neighbour queries among many things (the instances of a MultiMesh3D). Each tick:
 * `clear()`, `insert(i, x, z)` every thing, then `query(x, z, r, fn)`. The first query after inserting sorts the
 * items by cell (a counting sort over typed arrays; nothing is allocated once the arrays have grown). The cells are
 * a table over the items' bounds when that is small (up to about four cells per item) and hashed into about two
 * buckets per item when it is not, so a straggler far away does not slow the queries in a crowd.
 *
 *   grid.query(x, z, 2, (j, d2) => { … })  // every j within 2 m of (x, z), d2 its squared distance; return false to stop
 *
 * A query includes the item at (x, z) itself when it was inserted (d2 = 0). Results come in the same order every
 * run for the same inserts, so games stay repeatable. Pick cellSize near the radius you query with.
 */
export class SpatialGrid {
  /** Inserted items, in insertion order. */
  private ids = new Int32Array(64);
  private xs = new Float64Array(64);
  private zs = new Float64Array(64);
  private n = 0;
  /** Per item: its cell and that cell's bucket (scratch for the sort). */
  private cxs = new Float64Array(64);
  private czs = new Float64Array(64);
  private buckets = new Int32Array(64);
  /** The same items sorted by bucket, insertion order within one, with their cells. */
  private sIds = new Int32Array(64);
  private sXs = new Float64Array(64);
  private sZs = new Float64Array(64);
  private sCx = new Float64Array(64);
  private sCz = new Float64Array(64);
  /** Bucket b holds sorted items starts[b] … starts[b + 1] − 1. */
  private starts = new Int32Array(65);
  private cursor = new Int32Array(64);
  private sorted = true;
  /** The cells the items are in span minCx … maxCx and minCz … maxCz. */
  private minCx = 0;
  private maxCx = 0;
  private minCz = 0;
  private maxCz = 0;
  /** A table over those cells, row by row (z, then x), so the cells of one row are one run; width 0: hashed cells. */
  private width = 0;
  private height = 0;
  /** Buckets − 1 when hashed (a power of two). */
  private mask = 0;
  private readonly inv: number;

  constructor(readonly cellSize = 2) {
    if (!(cellSize > 0 && Number.isFinite(cellSize))) throw new Error(`SpatialGrid(cellSize): cellSize must be a number of metres above 0, got ${cellSize}`);
    this.inv = 1 / cellSize;
  }

  /** How many items were inserted since clear() (positions that are not finite numbers are left out: no query finds them). */
  get size(): number {
    return this.n;
  }

  clear() {
    this.n = 0;
    this.sorted = false;
  }

  insert(index: number, x: number, z: number) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    if (this.n === this.ids.length) this.grow();
    const k = this.n++;
    this.ids[k] = index;
    this.xs[k] = x;
    this.zs[k] = z;
    this.sorted = false;
  }

  /**
   * Calls fn(index, distanceSquared) for every inserted item within r of (x, z) (distance ≤ r), in no particular
   * order but the same one every run. fn returning false stops the query. Returns how many items fn was called with.
   */
  query(x: number, z: number, r: number, fn: (index: number, distanceSquared: number) => boolean | void): number {
    if (!this.sorted) this.sort();
    if (this.n === 0 || !(r >= 0)) return 0;
    const width = this.width;
    if (!width) return this.queryHashed(x, z, r, fn);
    const { inv, starts, sIds, sXs, sZs } = this;
    // the table's cells the circle overlaps, counted from its corner
    let x0 = Math.floor((x - r) * inv) - this.minCx;
    let x1 = Math.floor((x + r) * inv) - this.minCx;
    let z0 = Math.floor((z - r) * inv) - this.minCz;
    let z1 = Math.floor((z + r) * inv) - this.minCz;
    if (x0 < 0) x0 = 0;
    if (x1 > width - 1) x1 = width - 1;
    if (z0 < 0) z0 = 0;
    if (z1 > this.height - 1) z1 = this.height - 1;
    if (!(x0 <= x1 && z0 <= z1)) return 0;
    const r2 = r * r;
    let found = 0;
    for (let cz = z0; cz <= z1; cz++) {
      const row = cz * width;
      for (let k = starts[row + x0], end = starts[row + x1 + 1]; k < end; k++) {
        const dx = sXs[k] - x;
        const dz = sZs[k] - z;
        const d2 = dx * dx + dz * dz;
        if (d2 <= r2) {
          found++;
          if (fn(sIds[k], d2) === false) return found;
        }
      }
    }
    return found;
  }

  /** query() when the cells are hashed. */
  private queryHashed(x: number, z: number, r: number, fn: (index: number, distanceSquared: number) => boolean | void): number {
    const { n, inv, minCx, maxCx, minCz, maxCz, mask, starts, sIds, sXs, sZs, sCx, sCz } = this;
    // the cells the circle overlaps, within those that hold items
    let x0 = Math.floor((x - r) * inv);
    let x1 = Math.floor((x + r) * inv);
    let z0 = Math.floor((z - r) * inv);
    let z1 = Math.floor((z + r) * inv);
    if (x0 < minCx) x0 = minCx;
    if (x1 > maxCx) x1 = maxCx;
    if (z0 < minCz) z0 = minCz;
    if (z1 > maxCz) z1 = maxCz;
    if (!(x0 <= x1 && z0 <= z1)) return 0;
    const r2 = r * r;
    let found = 0;
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > n) {
      // more cells to look in than items: test every item
      for (let k = 0; k < n; k++) {
        const dx = sXs[k] - x;
        const dz = sZs[k] - z;
        const d2 = dx * dx + dz * dz;
        if (d2 <= r2) {
          found++;
          if (fn(sIds[k], d2) === false) return found;
        }
      }
      return found;
    }
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        const b = bucketOf(cx, cz, mask);
        for (let k = starts[b], end = starts[b + 1]; k < end; k++) {
          // a bucket also holds the other cells that hash to it
          if (sCx[k] !== cx || sCz[k] !== cz) continue;
          const dx = sXs[k] - x;
          const dz = sZs[k] - z;
          const d2 = dx * dx + dz * dz;
          if (d2 <= r2) {
            found++;
            if (fn(sIds[k], d2) === false) return found;
          }
        }
      }
    }
    return found;
  }

  /** Counting sort of the items into buckets by cell (stable: insertion order within a bucket). */
  private sort() {
    this.sorted = true;
    const { n, xs, zs, inv, buckets } = this;
    if (n === 0) return;
    let minX = xs[0], maxX = xs[0], minZ = zs[0], maxZ = zs[0];
    for (let k = 1; k < n; k++) {
      const x = xs[k], z = zs[k];
      if (x < minX) minX = x;
      else if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      else if (z > maxZ) maxZ = z;
    }
    // a cell only grows with the coordinate, so the cells of the bounds bound the cells
    const minCx = (this.minCx = Math.floor(minX * inv));
    const minCz = (this.minCz = Math.floor(minZ * inv));
    this.maxCx = Math.floor(maxX * inv);
    this.maxCz = Math.floor(maxZ * inv);
    const width = this.maxCx - minCx + 1;
    const height = this.maxCz - minCz + 1;
    const cells = width * height;
    const table = cells <= Math.max(1024, 4 * n);
    let size = cells;
    if (table) {
      this.width = width;
      this.height = height;
    } else {
      this.width = 0;
      size = 64;
      while (size < 2 * n) size *= 2;
      this.mask = size - 1;
    }
    if (this.starts.length < size + 1) {
      this.starts = new Int32Array(size + 1);
      this.cursor = new Int32Array(size);
    }
    const { starts, cursor, ids, sIds, sXs, sZs } = this;
    starts.fill(0, 0, size + 1);
    if (table) {
      for (let k = 0; k < n; k++) {
        const b = (Math.floor(zs[k] * inv) - minCz) * width + (Math.floor(xs[k] * inv) - minCx);
        buckets[k] = b;
        starts[b + 1]++;
      }
    } else {
      const { cxs, czs, mask } = this;
      for (let k = 0; k < n; k++) {
        const cx = Math.floor(xs[k] * inv);
        const cz = Math.floor(zs[k] * inv);
        cxs[k] = cx;
        czs[k] = cz;
        const b = bucketOf(cx, cz, mask);
        buckets[k] = b;
        starts[b + 1]++;
      }
    }
    for (let b = 0; b < size; b++) starts[b + 1] += starts[b];
    cursor.set(starts.subarray(0, size));
    if (table) {
      for (let k = 0; k < n; k++) {
        const j = cursor[buckets[k]]++;
        sIds[j] = ids[k];
        sXs[j] = xs[k];
        sZs[j] = zs[k];
      }
      return;
    }
    // hashed cells also keep each item's cell, to tell apart the cells that share a bucket
    const { cxs, czs, sCx, sCz } = this;
    for (let k = 0; k < n; k++) {
      const j = cursor[buckets[k]]++;
      sIds[j] = ids[k];
      sXs[j] = xs[k];
      sZs[j] = zs[k];
      sCx[j] = cxs[k];
      sCz[j] = czs[k];
    }
  }

  private grow() {
    const size = this.ids.length * 2;
    const ids = new Int32Array(size);
    const xs = new Float64Array(size);
    const zs = new Float64Array(size);
    ids.set(this.ids);
    xs.set(this.xs);
    zs.set(this.zs);
    this.ids = ids;
    this.xs = xs;
    this.zs = zs;
    this.cxs = new Float64Array(size);
    this.czs = new Float64Array(size);
    this.buckets = new Int32Array(size);
    this.sIds = new Int32Array(size);
    this.sXs = new Float64Array(size);
    this.sZs = new Float64Array(size);
    this.sCx = new Float64Array(size);
    this.sCz = new Float64Array(size);
  }
}

/** The bucket of cell (cx, cz) when the cells are hashed: its coordinates mixed, so neighbouring cells spread out. */
function bucketOf(cx: number, cz: number, mask: number): number {
  let h = Math.imul(cx | 0, 0x9e3779b1) ^ Math.imul(cz | 0, 0x85ebca6b);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return h & mask;
}

/** Materials that draw the same get the same key: same kind, same settings, same textures. */
function materialKey(m: THREE.Material): string {
  const parts = [m.type];
  for (const [k, v] of Object.entries(m)) {
    if (k === "uuid" || k === "name" || k === "id" || k === "version" || k === "userData" || k.startsWith("_")) continue;
    if (v instanceof THREE.Texture) parts.push(`${k}=${v.uuid}`);
    else if (v instanceof THREE.Color) parts.push(`${k}=${v.getHexString()}`);
    else if (v instanceof THREE.Vector2 || v instanceof THREE.Vector3 || v instanceof THREE.Euler) parts.push(`${k}=${v.toArray().join(",")}`);
    else if (v === null || (typeof v !== "object" && typeof v !== "function")) parts.push(`${k}=${v}`);
  }
  return parts.join(";");
}

function skeletonKey(s: THREE.Skeleton): string {
  return s.bones.map((b) => b.uuid).join(",") + ":" + s.boneInverses.map((m) => m.elements.map((x) => x.toFixed(5)).join(",")).join(";");
}

function attributesKey(g: THREE.BufferGeometry): string {
  return Object.entries(g.attributes)
    .map(([k, a]) => `${k}${a.itemSize}`)
    .sort()
    .join(",") + (Object.keys(g.morphAttributes).length ? "+morph" : "");
}
