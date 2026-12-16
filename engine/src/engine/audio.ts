import * as THREE from "three";
import { ZZFX } from "zzfx";
import { builtin, Node3D } from "./node.js";
import { natives } from "./harness/natives.js";
import { withNativeRandom } from "./random.js";
import type { GameSource } from "./source.js";

/**
 * Sounds from game.js's `sounds`: ZzFX parameter arrays (sound written as code) or files beside the game
 * ('sounds/theme.ogg'). Headless runs make no sound, but every sound played is in the trace.
 */
export type SoundTable = Record<string, number[] | string>;

export class AudioOut {
  private buffers = new Map<string, AudioBuffer>();
  private ctx: AudioContext | null = null;
  readonly listener: THREE.AudioListener | null = null;
  /** @internal the sounds playing from a node, whose panners follow their nodes (see follow). */
  readonly _sounds: { pan: PannerNode; node: THREE.Object3D }[] = [];
  /** Master volume, 0 to 1. */
  volume = 1;

  constructor(
    readonly sounds: SoundTable,
    private source: GameSource,
    readonly live: boolean,
  ) {
    if (live) {
      this.listener = new THREE.AudioListener();
      this.ctx = this.listener.context;
    }
  }

  /** Checks the table; returns problems. */
  static check(sounds: unknown): string[] {
    if (sounds === undefined) return [];
    if (!sounds || typeof sounds !== "object" || Array.isArray(sounds)) return ["sounds must be an object of { name: [ZzFX parameters] or 'file.ogg' }"];
    const out: string[] = [];
    for (const [k, v] of Object.entries(sounds as Record<string, unknown>)) {
      if (typeof v === "string") continue;
      if (!Array.isArray(v) || v.some((x) => x !== undefined && x !== null && typeof x !== "number")) out.push(`sounds.${k}: ZzFX parameters (a list of numbers) or a file path`);
    }
    return out;
  }

  /** Builds the ZzFX sounds and loads the files (live play only). */
  async prepare() {
    if (!this.ctx) return;
    for (const [name, def] of Object.entries(this.sounds)) {
      try {
        if (typeof def === "string") {
          const r = await natives.fetch(this.source.url(def));
          if (!r.ok) throw new Error(`cannot load ${def} (${r.status})`);
          this.buffers.set(name, await this.ctx.decodeAudioData(await r.arrayBuffer()));
        } else {
          const samples = withNativeRandom(() => ZZFX.buildSamples(...(def as number[])) as number[]);
          const buf = this.ctx.createBuffer(1, Math.max(1, samples.length), ZZFX.sampleRate);
          buf.getChannelData(0).set(samples);
          this.buffers.set(name, buf);
        }
      } catch (e) {
        console.warn(`sound "${name}": ${(e as Error).message}`);
      }
    }
  }

  /** Starts sound after the person's first click or key (browsers keep audio off until then). */
  unlock() {
    if (this.ctx && this.ctx.state !== "running") void this.ctx.resume();
  }

  has(name: string) {
    return name in this.sounds;
  }

  /**
   * Plays a sound (live play only; the tree warns about names game.js does not have). `at` places it at a world point;
   * `follow` places it at a node, and it moves with the node while it plays.
   */
  play(name: string, opts: { volume?: number; at?: THREE.Vector3; follow?: THREE.Object3D; pitch?: number; loop?: boolean } = {}): AudioBufferSourceNode | null {
    const ctx = this.ctx;
    const buf = this.buffers.get(name);
    if (!ctx || !buf || !this.listener || ctx.state !== "running") return null;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opts.pitch ?? 1;
    src.loop = opts.loop ?? false;
    const gain = ctx.createGain();
    gain.gain.value = (opts.volume ?? 1) * this.volume;
    let out: AudioNode = gain;
    if (opts.at || opts.follow) {
      const pan = ctx.createPanner();
      pan.panningModel = "HRTF";
      pan.distanceModel = "inverse";
      pan.refDistance = 4;
      if (opts.follow) {
        const sound = { pan, node: opts.follow };
        this._sounds.push(sound);
        place(sound);
        natives.listen(src, "ended", () => this._sounds.splice(this._sounds.indexOf(sound), 1));
      } else setPan(pan, opts.at!);
      gain.connect(pan);
      out = pan;
    }
    out.connect(this.listener.getInput());
    src.connect(gain);
    src.start();
    return src;
  }

  /**
   * Called each frame with the camera that draws: the listener goes where that camera is and faces where it faces,
   * and a sound playing from a node goes where its node is. So sound pans and fades as the camera and the nodes move.
   */
  follow(cam: THREE.Camera) {
    const l = this.listener;
    if (!l) return;
    cam.updateWorldMatrix(true, false);
    cam.matrixWorld.decompose(l.position, l.quaternion, l.scale);
    l.updateMatrixWorld(true);
    for (const s of this._sounds) place(s);
  }
}

const _pos = new THREE.Vector3();

function setPan(pan: PannerNode, p: THREE.Vector3) {
  pan.positionX.value = p.x;
  pan.positionY.value = p.y;
  pan.positionZ.value = p.z;
}

/** Puts a node's sound where the node is now. */
function place(s: { pan: PannerNode; node: THREE.Object3D }) {
  s.node.updateWorldMatrix(true, false);
  setPan(s.pan, _pos.setFromMatrixPosition(s.node.matrixWorld));
}

/** A sound that plays from its node's position (Godot's AudioStreamPlayer3D). `stream` names a sound in game.js. */
export class AudioStreamPlayer3D extends Node3D {
  stream = "";
  volume = 1;
  pitch = 1;
  loop = false;
  autoplay = false;
  /** Positional: louder when the camera is near. */
  positional = true;
  playing = false;
  private _node: AudioBufferSourceNode | null = null;

  constructor() {
    super();
    this.type = "AudioStreamPlayer3D";
  }
  /** @internal */
  _setup() {
    if (this.autoplay) this.play();
  }
  play() {
    const tree = this.tree;
    if (!tree) return;
    this.stop();
    // a stream game.js does not have plays nothing and is not traced as a sound: it warns, once per name
    if (!tree._soundKnown(this.stream, this)) return;
    this.playing = true;
    tree.trace.add({ tick: tree.tick, t: tree.time, kind: "sound", name: this.stream, node: this.name || this.type });
    // a positional sound plays from the node and moves with it while it plays
    this._node = tree.host.audio.play(this.stream, { volume: this.volume, pitch: this.pitch, loop: this.loop, follow: this.positional ? this : undefined });
    if (this._node) this._node.onended = () => (this.playing = false);
    else if (!this.loop) this.playing = false;
  }
  stop() {
    this._node?.stop();
    this._node = null;
    this.playing = false;
  }
  /** @internal */
  _exitTree() {
    this.stop();
  }
}
builtin(AudioStreamPlayer3D);
