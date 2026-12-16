import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import type { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { builtin, Node3D, type Props } from "./node.js";
import { declareShader, shaderParams, shaderPath, type BuiltShader } from "./shaders.js";
import type { SceneTree } from "./tree.js";

/** The ScreenEffects in each tree, in the order they entered it. */
const inTree = new WeakMap<SceneTree, Set<ScreenEffect>>();

/** The keys below are own, enumerable accessors (they list and inspect like the fields of other nodes). */
const EFFECT_KEYS = ["shader", "params"] as const;

/**
 * A pass over the whole frame, from a screen shader: `node(ScreenEffect, { shader: 'shaders/vignette.shader.js',
 * params: { strength: 0.6 }, order: 1 })`. The visible ScreenEffects in the tree run lowest `order` first, each on the
 * frame the one before made; with none, the frame draws as usual. Hide one (`visible = false`) to turn it off.
 * Assigning `shader` or `params` rebuilds it.
 */
export class ScreenEffect extends Node3D {
  /** Effects run lowest order first (the same order: the one that entered the tree first). */
  order = 0;
  private _shader: string | null = null;
  private _params: Record<string, unknown> = {};
  private _built: BuiltShader | null = null;
  private _placeholder: ShaderPass | null = null;

  constructor() {
    super();
    this.type = "ScreenEffect";
    for (const k of EFFECT_KEYS) ownAccessor(this, k);
  }

  /** Loads the shader it names with the game. */
  static declare(props: Props) {
    declareShader(shaderPath(props.shader, `${this.name}.shader`));
    shaderParams(props.params, `${this.name}.params`);
  }

  /** The screen shader ('shaders/vignette.shader.js'). */
  get shader(): string | null {
    return this._shader;
  }
  set shader(value: string | null) {
    this._shader = shaderPath(value, `${this.where()}.shader`);
    if (this.tree) this.build();
  }

  /** The shader's params, over its defaults and its params.json. Assign a new object to change them. */
  get params(): Record<string, unknown> {
    return this._params;
  }
  set params(value: Record<string, unknown>) {
    this._params = shaderParams(value, `${this.where()}.params`);
    if (this.tree) this.build();
  }

  private where() {
    return `${this._at ? this._at + ": " : ""}${this.constructor.name}`;
  }

  private build() {
    if (!this._shader) throw new Error(`${this.where()} needs shader: 'shaders/vignette.shader.js' (a shader of kind 'screen')`);
    const { built, placeholder } = this.tree!.host.shaders.pass(this._shader, this._params, this);
    this._built = built;
    this._placeholder = placeholder;
  }

  /** @internal the pass it draws with: its shader's, or the placeholder when that is broken */
  _pass(): ShaderPass {
    const b = this._built;
    return b?.pass && !b.broken ? b.pass : this._placeholder!;
  }

  /** @internal */
  _enterTree() {
    // a script class that declares `shader = …` (or params) as a field replaced the accessor with a plain value
    for (const k of EFFECT_KEYS) {
      const d = Object.getOwnPropertyDescriptor(this, k);
      if (d && "value" in d) {
        const rec = this as unknown as Record<string, unknown>;
        delete rec[k];
        ownAccessor(this, k);
        rec[k] = d.value;
      }
    }
    const tree = this.tree!;
    let set = inTree.get(tree);
    if (!set) inTree.set(tree, (set = new Set()));
    set.add(this);
    this.build();
  }

  /** @internal */
  _exitTree() {
    if (this.tree) inTree.get(this.tree)?.delete(this);
  }

  /** @internal for the dev page: a shader file changed */
  _usesShader(path: string) {
    return this._shader === path;
  }
  /** @internal builds the shader again */
  _applyShaders() {
    if (this.tree) this.build();
  }
}
builtin(ScreenEffect);

function ownAccessor(n: ScreenEffect, key: (typeof EFFECT_KEYS)[number]) {
  const d = Object.getOwnPropertyDescriptor(ScreenEffect.prototype, key)!;
  Object.defineProperty(n, key, { get: d.get, set: d.set, enumerable: true, configurable: true });
}

function shown(n: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = n; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/** The passes of the tree's visible ScreenEffects, lowest order first; empty when there are none. */
export function screenPasses(tree: SceneTree): ShaderPass[] {
  const set = inTree.get(tree);
  if (!set?.size) return [];
  return [...set]
    .filter(shown)
    .sort((a, b) => a.order - b.order)
    .map((e) => e._pass());
}

/**
 * Draws a frame through screen passes: the scene into a render target, each pass on the one before, the last to the
 * canvas (three's EffectComposer). The scene is drawn into the target as it would be on the canvas, tone mapped and
 * in the output colour space, each material as it says (an sRGB background is not tone mapped): three does that for
 * a target it treats as the display (isXRRenderTarget, as WebXRManager sets it). So a frame with effects looks like
 * one without, and each pass works on the colours as they show; there is no OutputPass, which would tone map the
 * whole frame a second time.
 */
export class EffectStack {
  private composer: EffectComposer;
  private scenePass = new RenderPass(new THREE.Scene(), new THREE.Camera());
  private size = new THREE.Vector2();

  constructor(private renderer: THREE.WebGLRenderer) {
    // half floats keep the 8 bits of each colour the canvas would get; 4 samples as the canvas's antialias
    this.composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer.setPixelRatio(1);
    for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      t.texture.colorSpace = renderer.outputColorSpace;
      (t as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    }
  }

  /** Draws the scene through the passes, counting every pass's draw calls in renderer.info. */
  render(scene: THREE.Scene, camera: THREE.Camera, passes: ShaderPass[]) {
    const r = this.renderer;
    r.getDrawingBufferSize(this.size);
    const t = this.composer.renderTarget1;
    if (t.width !== this.size.x || t.height !== this.size.y) this.composer.setSize(this.size.x, this.size.y);
    this.scenePass.scene = scene;
    this.scenePass.camera = camera;
    this.composer.passes = [this.scenePass, ...passes];
    const autoReset = r.info.autoReset;
    r.info.autoReset = false;
    r.info.reset();
    try {
      this.composer.render(0);
    } finally {
      r.info.autoReset = autoReset;
    }
  }
}
