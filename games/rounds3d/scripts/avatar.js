// Player avatar: the rounded "common worker" rig (sphere head, little arms and legs) from
// friendslop-base — MIT License, Copyright (c) 2026 Friendslop Base contributors. The GLB
// (assets/common-worker.glb) is generated there by tools/generate-assets.py: 14 bones with
// rigid weights, clips Idle/Walk/Sprint/Crouch/Jump/Hold, and the head split into a Cranium
// (weighted to `jaw`) over a Jawbowl (weighted to `head`) so the skull hinges open like a lid.
//
// Ported here from friendslop's src/client/rendering/scene.ts: material tint per player color,
// the repose/hinge driven-bone pattern (mixer writes pose → we add offsets on top), and the
// mouth opening from a voice level. Gameplay code never touches bones; it sets mouth targets.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as skinClone } from 'three/addons/utils/SkeletonUtils.js';

const HINGE_AXIS = new THREE.Vector3(1, 0, 0);
const SPIN = new THREE.Quaternion();
export const MOUTH_OPEN = 0.5; // radians of jaw lid travel at full voice level
const HOLD_LIFT = -1.1; // both arms up: this arena's players always hold a weapon

let templatePromise = null;

/** Loads the shared rigged template once; every instance clones from it (skeleton-safe). */
export function avatarTemplate() {
  if (!templatePromise) {
    // relative to this module (scripts/avatar.js): ../assets lands on /g/<gen>/assets/… in dev
    // and studio, game/assets/… in the static Pages build — both keep the folder layout
    templatePromise = new GLTFLoader()
      .loadAsync(new URL('../assets/common-worker.glb', import.meta.url).href)
      .catch((err) => {
        templatePromise = null; // let a retry (or the harness) try again
        throw err;
      });
  }
  return templatePromise;
}

/** One rigged player: clips + runtime-driven bones on top of whatever pose the mixer wrote. */
export class RigAvatar {
  /** @param colorHex per-player tint for jacket/body (nose/mouth derive from it) */
  constructor(colorHex) {
    this.root = new THREE.Group();
    this.built = false;
    this.colorHex = colorHex;
    this.mouth = 0; // smoothed 0..1 voice level
    this.mouthTarget = 0;
    this._prev = new THREE.Vector3();
    this._speed = 0;
    this.color = null; // THREE.Color of the tint, for cosmetics later
    this.materials = []; // cloned materials, keyed by name — hats/skins re-tint via these
  }

  /** Builds the clone + mixer. Async: the actor stays hidden until it resolves. */
  async build() {
    const { scene, animations } = await avatarTemplate();
    const body = skinClone(scene);
    this.color = new THREE.Color(this.colorHex);
    body.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      // keep the material's shape: three only draws an array via geometry.groups, so a single
      // material must stay single — wrapping it in an array makes the mesh vanish silently
      const single = !Array.isArray(o.material);
      const mats = single ? [o.material] : o.material;
      const out = mats.map((m) => this._tint(m));
      o.material = single ? out[0] : out;
    });
    // the exported rig faces local +Z (verified by close-up probe), same as our actor's forward;
    // friendslop's yaw+PI was for their camera convention, not this model's facing
    const facing = new THREE.Group();
    facing.scale.setScalar(0.9); // 1.85u rig scaled onto our 1.6u hitbox
    facing.add(body);
    this.root.add(facing);

    this.mixer = new THREE.AnimationMixer(body);
    this.actions = new Map();
    for (const clip of animations ?? []) this.actions.set(clip.name.split('|').at(-1) ?? clip.name, this.mixer.clipAction(clip));
    this.current = '';
    this._play('Idle');

    const bone = (name) => body.getObjectByName(name);
    const driven = (name) => {
      const b = bone(name);
      return b ? { bone: b, posed: b.quaternion.clone() } : undefined;
    };
    this.head = driven('head');
    this.jaw = driven('jaw');
    this.armL = driven('armL');
    this.armR = driven('armR');
    this.driven = [this.head, this.jaw, this.armL, this.armR].filter(Boolean);
    this.built = true;
  }

  /** Per-player tint, same recipe friendslop uses: jacket/body take the color, nose lightens,
   *  mouth takes its complement so the lid interior reads inside the skull. */
  _tint(m) {
    const copy = m.clone();
    if (!this.color) return copy;
    if (copy.name.startsWith('Jacket') || copy.name.startsWith('Body')) {
      copy.color.copy(this.color);
      copy.roughness = 0.55;
    } else if (copy.name.startsWith('Nose')) {
      const hsl = { h: 0, s: 0, l: 0 };
      this.color.getHSL(hsl);
      copy.color.setHSL(hsl.h, 1.0, Math.min(0.85, hsl.l * 1.25 + 0.1));
      copy.roughness = 0.5;
    } else if (copy.name.startsWith('Mouth')) {
      const hsl = { h: 0, s: 0, l: 0 };
      this.color.getHSL(hsl);
      copy.color.setHSL((hsl.h + 0.5) % 1.0, 1.0, 0.48);
      copy.roughness = 0.5;
    }
    this.materials.push(copy);
    return copy;
  }

  _play(desired, speed = 1) {
    for (const [name, action] of this.actions) {
      if (!name.includes(desired)) continue;
      if (name !== this.current) {
        const cur = this.actions.get(this.current);
        if (cur) cur.fadeOut(0.15);
        action.reset().fadeIn(0.15).play();
        this.current = name;
      }
      action.timeScale = speed;
      return action;
    }
    return null;
  }

  /** Restore the driven bones to what the mixer last wrote, step the mixer, re-capture: keeps
   *  our offsets from compounding frame over frame (ported verbatim in spirit from friendslop). */
  _repose(dt) {
    for (const d of this.driven) d.bone.quaternion.copy(d.posed);
    this.mixer.update(dt);
    for (const d of this.driven) d.posed.copy(d.bone.quaternion);
  }

  /** Rotate one bone about its own X on top of the posed quaternion. */
  _hinge(d, angle) {
    if (!d) return;
    d.bone.quaternion.copy(d.posed).multiply(SPIN.setFromAxisAngle(HINGE_AXIS, angle));
  }

  /**
   * Advance one frame. `worldPos` is the actor's current world position (velocity estimate for
   * walk cycling), `airborne` picks the Jump clip, `mouthTarget` is the smoothed voice level.
   */
  update(dt, worldPos, airborne, mouthTarget = this.mouthTarget) {
    if (!this.built) return;
    this.mouthTarget = mouthTarget;
    // horizontal speed from our own movement — works identically on authority and client sides
    const moved = Math.hypot(worldPos.x - this._prev.x, worldPos.z - this._prev.z);
    this._prev.copy(worldPos);
    const inst = dt > 0 ? moved / dt : 0;
    this._speed += (inst - this._speed) * Math.min(1, dt * 10); // smooth snapshot steps
    const desired = airborne ? 'Jump' : this._speed > 0.15 ? 'Walk' : 'Idle';
    const rate = desired === 'Walk' ? Math.max(0.45, Math.min(1.65, this._speed / 2.25)) : 1;
    this._play(desired, rate);
    this._repose(dt);
    this._hinge(this.armL, HOLD_LIFT); // weapon held: both arms up, like friendslop's hold pose
    this._hinge(this.armR, HOLD_LIFT);
    this.mouth += (this.mouthTarget - this.mouth) * Math.min(1, dt * 24);
    this._hinge(this.jaw, -this.mouth * MOUTH_OPEN);
  }
}