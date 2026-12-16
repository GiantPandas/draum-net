import { loadSafe, type AssetModule, type Problem, type SafeResult, type Status } from "skap/runtime";
import * as THREE from "three";
import { clone as cloneObject } from "three/addons/utils/SkeletonUtils.js";
import { io } from "./harness/io.js";
import { builtin, Node3D, type Props } from "./node.js";
import { markPart } from "./parts.js";
import { declareMaterialShaders, materialShaders, shaderFor, warnUnmatched, type MaterialShaders } from "./shaders.js";
import type { GameSource } from "./source.js";

/**
 * skap assets in the game. Every asset a scene description names is loaded before the first tick (so adding one
 * mid-game is synchronous and deterministic), built once per set of params, and cloned for each node.
 */

interface ClipDef {
  duration: number;
  loop?: boolean;
  animate(root: THREE.Object3D, t: number, params: Record<string, unknown>): void;
}

const declared = new Map<string, { src: string; params: Record<string, unknown> }>();

function stable(v: unknown): string {
  if (!v || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  return `{${Object.keys(v as object)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
    .join(",")}}`;
}

export function assetKey(src: string, params: Record<string, unknown> = {}) {
  return `${normalise(src)}|${stable(params)}`;
}

function normalise(src: string) {
  return src.replace(/^\.?\//, "");
}

/** Records that a scene uses this asset with these params, so it is loaded before the game starts. */
export function declareAsset(src: unknown, params: unknown = {}) {
  if (typeof src !== "string" || !src) return;
  const p = params && typeof params === "object" ? (params as Record<string, unknown>) : {};
  declared.set(assetKey(src, p), { src: normalise(src), params: p });
}

/** One asset built with one set of params. */
export class LoadedAsset {
  /** Keyframed clips of the original build, for cloning. */
  private baked: THREE.AnimationClip[] = [];

  constructor(
    readonly src: string,
    readonly params: Record<string, unknown>,
    readonly result: SafeResult,
    readonly clipDefs: Record<string, ClipDef>,
  ) {
    if (result.asset?.clips.length) this.baked = result.asset.bake();
  }

  get status(): Status {
    return this.result.status;
  }
  get problems(): Problem[] {
    return this.result.problems;
  }
  get clipNames(): string[] {
    return this.result.asset?.clips.map((c) => c.name) ?? [];
  }
  get values(): Record<string, unknown> {
    return this.result.asset?.values ?? {};
  }

  /** A copy of the built model, with the clips retargeted to it. */
  instance(): { root: THREE.Object3D; clips: THREE.AnimationClip[] } {
    const src = this.result.root;
    const root = cloneObject(src);
    if (!this.baked.length) return { root, clips: [] };
    const a: THREE.Object3D[] = [];
    const b: THREE.Object3D[] = [];
    src.traverse((o) => a.push(o));
    root.traverse((o) => b.push(o));
    const map = new Map<string, string>();
    a.forEach((o, i) => map.set(o.uuid, b[i].uuid));
    const clips = this.baked.map(
      (c) =>
        new THREE.AnimationClip(
          c.name,
          c.duration,
          c.tracks.map((t) => {
            const dot = t.name.indexOf(".");
            const id = map.get(t.name.slice(0, dot)) ?? t.name.slice(0, dot);
            const Track = t.constructor as new (name: string, times: ArrayLike<number>, values: ArrayLike<number>) => THREE.KeyframeTrack;
            return new Track(`${id}${t.name.slice(dot)}`, t.times, t.values);
          }),
        ),
    );
    return { root, clips };
  }
}

export interface AssetStatus {
  src: string;
  params: Record<string, unknown>;
  status: Status;
  problems: Problem[];
  type?: string;
  name?: string;
  clips: string[];
  triangles: number;
}

export class AssetLibrary {
  /** The assets loaded before the game started (the ones scenes name), by assetKey. */
  private entries = new Map<string, LoadedAsset>();
  /**
   * The assets loaded while a game ran (a script changed an Asset's src or params), by assetKey. A later change to one
   * loads faster; get() does not read them, so what a run can make at once does not depend on earlier runs.
   */
  private later = new Map<string, LoadedAsset>();
  /** Called when an asset was rebuilt (the dev page swaps it into the running game). */
  onReload: ((src: string) => void) | null = null;

  constructor(private source: GameSource) {}

  private async build(src: string, params: Record<string, unknown>, mod: () => Promise<Record<string, unknown>>): Promise<LoadedAsset> {
    const stem = src.replace(/\.asset\.m?js$/, "");
    const saved = await this.source.text(`${stem}.params.json`).catch(() => null);
    let fileParams: Record<string, unknown> = {};
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) fileParams = parsed;
      } catch {
        /* a broken params file: skap's check reports it; the game uses the scene's values */
      }
    }
    let defs: Record<string, ClipDef> = {};
    const result = await loadSafe(async () => {
      const m = (await mod()) as AssetModule;
      if (m.clips && typeof m.clips === "object") defs = m.clips as Record<string, ClipDef>;
      return m;
    }, { ...fileParams, ...params });
    return new LoadedAsset(src, params, result, defs);
  }

  /** Loads every asset the game's scenes declared that is not loaded yet, in a fixed order. */
  async loadDeclared(): Promise<void> {
    const keys = [...declared.keys()].filter((k) => !this.entries.has(k)).sort();
    for (const key of keys) {
      const d = declared.get(key)!;
      this.entries.set(key, await this.build(d.src, d.params, () => this.source.import(d.src)));
    }
  }

  get(src: string, params: Record<string, unknown> = {}): LoadedAsset {
    const key = assetKey(src, params);
    const a = this.entries.get(key);
    if (!a) {
      throw new Error(
        `the asset ${src} with params ${stable(params)} was not loaded before the game started: describe it with node(Asset, { src, params }) at the top level of a scene or script file, so it loads with the game`,
      );
    }
    return a;
  }

  /** True when the game loaded the asset with these params before it started: get() gives it. */
  has(src: string, params: Record<string, unknown> = {}): boolean {
    return this.entries.has(assetKey(src, params));
  }

  /**
   * The asset with these params, loaded now if it is not loaded yet (a script changed an Asset's src or params). Call
   * it through a tracked load: it may resolve at once.
   */
  async load(src: string, params: Record<string, unknown> = {}): Promise<LoadedAsset> {
    const key = assetKey(src, params);
    let a = this.entries.get(key) ?? this.later.get(key);
    if (!a) {
      const s = normalise(src);
      a = await this.build(s, params, () => this.source.import(s));
      this.later.set(key, a);
    }
    return a;
  }

  /** The asset as get() gives it, or as load() loaded it while a game ran: what a node shows, for the dev page's reload. */
  loaded(src: string, params: Record<string, unknown> = {}): LoadedAsset {
    return this.later.get(assetKey(src, params)) ?? this.get(src, params);
  }

  /** Builds an asset again from its changed files, for every set of params it is used with. */
  async reload(src: string): Promise<void> {
    const s = normalise(src);
    let mod: Promise<Record<string, unknown>> | null = null;
    for (const map of [this.entries, this.later]) {
      for (const [key, a] of map) {
        if (a.src !== s) continue;
        mod ??= this.source.reimport(s);
        const m = mod;
        map.set(key, await this.build(a.src, a.params, () => m));
      }
    }
    this.onReload?.(s);
  }

  /** Every loaded asset and its status. */
  statuses(): AssetStatus[] {
    return [...this.entries.values(), ...this.later.values()].map((a) => {
      let triangles = 0;
      a.result.root.traverse((o) => {
        const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
        if ((o as THREE.Mesh).isMesh && g) triangles += (g.index ? g.index.count : (g.attributes.position?.count ?? 0)) / 3;
      });
      return {
        src: a.src,
        params: a.params,
        status: a.status,
        problems: a.problems,
        type: a.result.asset?.header.type,
        name: a.result.asset?.header.name,
        clips: a.clipNames,
        triangles: Math.round(triangles),
      };
    });
  }
}

interface Rest {
  o: THREE.Object3D;
  p: THREE.Vector3;
  q: THREE.Quaternion;
  s: THREE.Vector3;
  v: boolean;
}

/**
 * A skap asset in the scene: `node(Asset, { name: 'model', src: 'assets/knight.asset.js', params: { … } })`.
 * `play('walk')` runs a clip through an AnimationMixer, `pose('open', t)` sets one at a time, `animationFinished`
 * fires when a clip that does not loop ends. A broken asset shows as skap's red placeholder.
 * `materials: { cloth: { shader: 'shaders/glow.shader.js', params } }` draws parts with shader assets: keys are part
 * (mesh) names or material names of the asset, '*' every material.
 *
 * `src`, `params` (a new object or a change in place) and `shadows` can be changed while the game runs. The model is
 * built again in the same tick when the game loaded that asset with those params at the start (a scene names it),
 * else at the tick boundary after it loads: a tracked load, also when the page has it from an earlier run, so every
 * run and its replay build it at the same tick.
 */
export class Asset extends Node3D {
  /** The asset file, from the game folder. */
  src = "";
  params: Record<string, unknown> = {};
  /** Shader assets for the asset's materials, by part name, material name or '*'. */
  materials: MaterialShaders = {};
  /** The model casts and receives shadows. */
  shadows = true;
  /** The built model (a copy of the asset's root). */
  model: THREE.Object3D | null = null;
  status: Status = "broken";
  problems: Problem[] = [];
  /** The clip playing, or null. */
  current: string | null = null;
  /** Playback speed of clips. */
  speed = 1;
  private _mixer: THREE.AnimationMixer | null = null;
  private _actions = new Map<string, THREE.AnimationAction>();
  private _clipList: THREE.AnimationClip[] = [];
  private _loaded: LoadedAsset | null = null;
  private _rest: Rest[] | null = null;
  /** The parts' own materials, while shaders replace them. */
  private _originals = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  /** The src and params of the model (as assetKey gives them), or of the one on its way. */
  private _key = "";
  /** src, params and params' own keys and values as _tick last compared them; `deep` when a value is an object. */
  private _seen: { src: string; params: unknown; values: unknown[]; deep: boolean } = { src: "", params: null, values: [], deep: false };
  /** The shadows the model's meshes have. */
  private _shadowsGiven = true;

  constructor() {
    super();
    this.type = "Asset";
  }

  static declare(props: Props) {
    declareAsset(props.src, props.params);
    declareMaterialShaders(materialShaders(props.materials, this.name));
  }

  /** @internal */
  _enterTree() {
    if (this.model) return;
    if (!this.src) throw new Error(`${this._at ? this._at + ": " : ""}an Asset needs src, the asset file from the game folder ('assets/chest.asset.js')`);
    this.build(this.tree!.host.assets.get(this.src, this.params));
  }

  private build(a: LoadedAsset) {
    this._loaded = a;
    this._key = assetKey(a.src, a.params);
    // the next tick compares src and params with the model's
    this._seen.params = null;
    this._shadowsGiven = this.shadows;
    const { root, clips } = a.instance();
    if (this.shadows) {
      root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
    }
    this.model = root;
    this._originals.clear();
    if (a.status !== "broken") this.shade();
    this.status = a.status;
    this.problems = a.problems;
    this._clipList = clips;
    this._mixer = clips.length ? new THREE.AnimationMixer(root) : null;
    this._actions.clear();
    this._rest = null;
    if (this._mixer) {
      this._mixer.addEventListener("finished", (e) => { // native-ok: three's EventDispatcher
        const name = (e as unknown as { action: THREE.AnimationAction }).action.getClip().name;
        if (this.current === name) this.current = null;
        this.emit("animationFinished", name);
      });
    }
    markPart(root);
    this.add(root);
    if (a.status === "broken" && this.tree) {
      this.tree._warn(`asset ${this.src} is broken: ${a.problems.find((p) => p.level === "error")?.message ?? "see draum check"} (draum skap check ${this.src} shows why)`, this);
    }
  }

  /** Draws the parts `materials` names with their shaders, built on each part's own material. */
  private shade() {
    const m = materialShaders(this.materials, `${this._at ? this._at + ": " : ""}${this.constructor.name}`);
    if (!Object.keys(m).length && !this._originals.size) return;
    const lib = this.tree!.host.shaders;
    const names = new Set<string>();
    this.model!.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      let own = this._originals.get(mesh);
      if (!own) this._originals.set(mesh, (own = mesh.material));
      names.add(mesh.name);
      const one = (base: THREE.Material) => {
        names.add(base.name);
        const use = shaderFor(m, mesh.name, base.name);
        return use ? lib.material(use.shader, use.params ?? {}, base, this) : base;
      };
      mesh.material = Array.isArray(own) ? own.map(one) : one(own);
    });
    warnUnmatched(m, names, this.src, this);
  }

  /** @internal for the dev page: a shader file changed */
  _usesShader(path: string) {
    return Object.values(materialShaders(this.materials, this.constructor.name)).some((u) => u.shader === path);
  }
  /** @internal builds the shaders again */
  _applyShaders() {
    if (this.model && this.status !== "broken") this.shade();
  }

  /**
   * @internal builds the model again, keeping the clip that was playing: from `a` (src or params changed), or from
   * the asset it shows (its files changed: the dev page reloaded it)
   */
  _swap(a = this.tree!.host.assets.loaded(this._loaded!.src, this._loaded!.params)) {
    const playing = this.current;
    if (this.model) this.remove(this.model);
    this._mixer?.stopAllAction();
    this.model = null;
    this.current = null;
    this.build(a);
    if (playing && this.clips.includes(playing)) this.play(playing);
  }

  /** The asset's clip names. */
  get clips(): string[] {
    return this._loaded?.clipNames ?? [];
  }

  /** The asset's header (type, name, tags…), when it built. */
  get header() {
    return this._loaded?.result.asset?.header ?? null;
  }

  /** The param values it was built with. */
  get values() {
    return this._loaded?.values ?? {};
  }

  /**
   * Plays a clip. Playing the clip that is already playing does nothing (pass restart to start it over). Clips the
   * asset marks `loop` repeat; others stop on their last pose and emit animationFinished.
   */
  play(name: string, opts: { fade?: number; speed?: number; restart?: boolean } = {}) {
    if (!this._mixer) {
      if (this.status === "broken") return;
      throw new Error(`asset ${this.src} has no clips to play (it has: none)`);
    }
    if (this.current === name && !opts.restart) return;
    const clip = this._clipList.find((c) => c.name === name);
    if (!clip) throw new Error(`asset ${this.src} has no clip "${name}" (clips: ${this.clips.join(", ") || "none"})`);
    let action = this._actions.get(name);
    if (!action) {
      action = this._mixer.clipAction(clip);
      const loops = this._loaded?.clipDefs[name]?.loop === true;
      action.setLoop(loops ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      action.clampWhenFinished = !loops;
      this._actions.set(name, action);
    }
    const fade = opts.fade ?? 0.15;
    const prev = this.current ? this._actions.get(this.current) : null;
    action.reset();
    action.timeScale = opts.speed ?? 1;
    action.play();
    if (prev && prev !== action && fade > 0) prev.crossFadeTo(action, fade, false);
    else if (prev && prev !== action) prev.stop();
    this.current = name;
  }

  /** Stops every clip; the model stays in its current pose. */
  stop() {
    this._mixer?.stopAllAction();
    this.current = null;
  }

  /** Sets the model to a clip at a time (seconds), from its rest pose, without the mixer. `pose(null)`: rest pose. */
  pose(name: string | null, t = 0) {
    if (!this.model || !this._loaded) return;
    this.stop();
    if (!this._rest) {
      this._rest = [];
      this.model.traverse((o) => this._rest!.push({ o, p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone(), v: o.visible }));
    }
    for (const r of this._rest) {
      r.o.position.copy(r.p);
      r.o.quaternion.copy(r.q);
      r.o.scale.copy(r.s);
      r.o.visible = r.v;
    }
    if (name === null) return;
    const def = this._loaded.clipDefs[name];
    if (!def) throw new Error(`asset ${this.src} has no clip "${name}" (clips: ${this.clips.join(", ") || "none"})`);
    def.animate(this.model, Math.min(Math.max(t, 0), def.duration), this._loaded.values);
  }

  /** @internal */
  _tick(dt: number) {
    if (this.model) {
      if (!this._same()) {
        this._look();
        const key = assetKey(this.src, this.params);
        if (key !== this._key) this._change(key);
      }
      // shadows changed while the game runs: every mesh of the model gets the new value
      if (this.shadows !== this._shadowsGiven) {
        this._shadowsGiven = this.shadows;
        this.model?.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = this.shadows;
        });
      }
    }
    if (this._mixer && this.current) this._mixer.update(dt * this.speed);
  }

  /**
   * True while src and params are what _tick last compared: the same src, the same params object with the same own
   * keys and values. A params value that is an object can change inside, so then the key is compared every tick.
   */
  private _same(): boolean {
    const seen = this._seen;
    const p = this.params;
    if (this.src !== seen.src || p !== seen.params || seen.deep) return false;
    const values = seen.values;
    let i = 0;
    for (const k in p) {
      if (values[i] !== k || values[i + 1] !== p[k]) return false;
      i += 2;
    }
    return i === values.length;
  }

  /** Notes src and params as they are now, for _same. */
  private _look() {
    const values: unknown[] = [];
    let deep = false;
    for (const k in this.params) {
      const v = this.params[k];
      values.push(k, v);
      if (v !== null && typeof v === "object") deep = true;
    }
    this._seen = { src: this.src, params: this.params, values, deep };
  }

  /**
   * A script changed src or params: the model is built again, in this tick when the game loaded that asset before it
   * started, else when the tracked load delivers it.
   */
  private _change(key: string) {
    this._key = key;
    const lib = this.tree!.host.assets;
    if (lib.has(this.src, this.params)) return this._swap(lib.get(this.src, this.params));
    const src = this.src;
    // a copy: a later change in place is a change of its own
    const params = structuredClone(this.params);
    io.track(`load of "${src}"`, this, () => lib.load(src, params)).then(
      (a) => {
        if (this._key !== key) return;
        if (this.tree) this._swap(a);
        else {
          // out of the tree (a pool): it shows the model it had, and the change starts again when it is back
          this._key = assetKey(this._loaded!.src, this._loaded!.params);
          this._seen.params = null;
        }
      },
      (e) => this.tree?._error(e, this, `loading ${src}`),
    );
  }
}
builtin(Asset);
