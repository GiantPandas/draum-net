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
import { SKINS } from './cosmetics.js';

// hat prototypes are built once per id and cloned for each wearer (geometry shared)
const hatProtos = new Map();

/** Procedural hats, ported from BassSpace Brawl's scene.ts — sized for this rig's head. */
function makeHat(id) {
  if (hatProtos.has(id)) return hatProtos.get(id);
  const g = new THREE.Group();
  const part = (geo, color, y, z = 0, extra = {}) => {
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...extra }));
    m.position.set(0, y, z);
    m.castShadow = true;
    g.add(m);
    return m;
  };
  if (id === 'cap') {
    const dome = part(new THREE.SphereGeometry(0.24, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), '#35528c', -0.02);
    dome.scale.set(1, 0.75, 1);
    part(new THREE.BoxGeometry(0.36, 0.03, 0.24), '#35528c', -0.01, 0.24);
  } else if (id === 'party') {
    part(new THREE.ConeGeometry(0.2, 0.5, 16), '#ff5da2', 0.17);
    part(new THREE.SphereGeometry(0.07, 10, 8), '#ffd800', 0.44);
  } else if (id === 'tophat') {
    part(new THREE.CylinderGeometry(0.34, 0.34, 0.03, 20), '#1c1c22', 0.03);
    part(new THREE.CylinderGeometry(0.2, 0.22, 0.4, 20), '#1c1c22', 0.24);
  } else if (id === 'halo') {
    const h = part(new THREE.TorusGeometry(0.2, 0.035, 8, 24), '#ffd800', 0.2, 0, { emissive: '#b8860b', emissiveIntensity: 0.7 });
    h.rotation.x = Math.PI / 2;
  }
  hatProtos.set(id, g);
  return g;
}

const HINGE_AXIS = new THREE.Vector3(1, 0, 0);
const SPIN = new THREE.Quaternion();
export const MOUTH_OPEN = 0.5; // radians of jaw lid travel at full voice level
const HOLD_LIFT = -1.1; // both arms up: this arena's players always hold a weapon
const POISON_GREEN = new THREE.Color('#2ee06a');
const HIT_WHITE = new THREE.Color('#ffffff');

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
    // animation-feel state (see update): airborne/walk hysteresis, eased cycle rate, recoil kick
    this._air = false;
    this._airT = 0;
    this._walking = false;
    this._rate = 1;
    this._kick = 0;
    this.color = new THREE.Color(this.colorHex); // base player tint; classic skin keeps it
    this.matsByName = new Map(); // cloned materials by source name — skins re-tint these
    this.hatGroup = null;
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
    this.facing = facing; // run lean tips this group; the mixer never writes to it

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
    // materials for feedback tints (hit flash whitens everything; poison rims the jacket/body):
    // each record keeps its base emissive so decay returns to exactly what the tint recipe wrote
    this._mats = [];
    body.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (!m || !m.emissive) continue;
        this._mats.push({ mat: m, e: m.emissive.clone(), i: m.emissiveIntensity ?? 1, tintable: /^Jacket|^Body/.test(m.name ?? '') });
      }
    });
    this.poisoned = false;
    this._flashT = 0;
    this.built = true;
  }

  /** White hit-flash pulse (decays over ~200ms) — purely cosmetic feedback, both tabs call it. */
  hitFlash() {
    this._flashT = 1;
  }

  /** Poison status rim: a green shimmer on the tintable materials while poisoned. */
  setPoisoned(on) {
    if (this.poisoned === !!on) return;
    this.poisoned = !!on;
    this._applyTints(); // apply/restore immediately — no waiting for the next frame
  }

  _tintC = new THREE.Color();
  _applyTints() {
    const fl = this._flashT;
    for (const rec of this._mats) {
      this._tintC.copy(rec.e);
      let intensity = rec.i;
      if (this.poisoned && rec.tintable) {
        this._tintC.lerp(POISON_GREEN, 0.45);
        intensity = Math.max(intensity, 0.4);
      }
      if (fl > 0) {
        this._tintC.lerp(HIT_WHITE, fl * 0.9);
        intensity += fl * 1.4;
      }
      rec.mat.emissive.copy(this._tintC);
      rec.mat.emissiveIntensity = intensity;
    }
  }

  /** Per-player tint, same recipe friendslop uses: jacket/body take the color, nose lightens,
   *  mouth takes its complement so the lid interior reads inside the skull. */
  _tint(m) {
    const copy = m.clone();
    this.matsByName.set(copy.name ?? '', copy);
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
    return copy;
  }

  /** Apply a Cosmetics value: recolour via the skin entry, swap the hat on the head bone. */
  applyCosmetics(cos) {
    const skin = SKINS.find((s) => s.id === cos?.skin) ?? SKINS[0];
    const base = new THREE.Color(skin.jacket ?? this.colorHex);
    const body = new THREE.Color(skin.body ?? skin.jacket ?? this.colorHex);
    const jacket = this.matsByName.get('Jacket / tintable');
    if (jacket) jacket.color.copy(base);
    const bodyMat = this.matsByName.get('Body / tintable'); // some rigs split jacket/body
    if (bodyMat) bodyMat.color.copy(body);
    const nose = this.matsByName.get('Nose / tintable');
    if (nose) {
      if (skin.nose) nose.color.set(skin.nose);
      else {
        const hsl = { h: 0, s: 0, l: 0 };
        base.getHSL(hsl);
        nose.color.setHSL(hsl.h, hsl.s * 0.45, Math.min(0.85, hsl.l * 0.78 + 0.06));
      }
    }
    if (this.hatGroup) {
      this.hatGroup.removeFromParent();
      this.hatGroup = null;
    }
    if (cos?.hat && this.head) {
      this.hatGroup = makeHat(cos.hat).clone();
      // the head bone's +Y runs up the skull; sit the hat on the crown so it rides head motion
      this.hatGroup.position.set(0, 0.42, 0);
      this.head.bone.add(this.hatGroup);
    }
  }

  _play(desired, speed = 1) {
    for (const [name, action] of this.actions) {
      if (!name.includes(desired)) continue;
      if (name !== this.current) {
        const cur = this.actions.get(this.current);
        if (cur) cur.fadeOut(0.25); // longer blends: stance swaps read as transitions, not cuts
        action.reset().fadeIn(0.25).play();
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
   * walk cycling; airborne is derived here with hysteresis so interpolated y never flip-flops
   * clips), `mouthTarget` is the smoothed voice level.
   */
  update(dt, worldPos, mouthTarget = this.mouthTarget) {
    if (!this.built) return;
    this.mouthTarget = mouthTarget;
    // horizontal speed from our own movement — works identically on authority and client sides
    const moved = Math.hypot(worldPos.x - this._prev.x, worldPos.z - this._prev.z);
    this._prev.copy(worldPos);
    const inst = dt > 0 ? moved / dt : 0;
    this._speed += (inst - this._speed) * Math.min(1, dt * 10); // smooth snapshot steps

    // airborne hysteresis: enter above 0.15u, exit below 0.04u with a minimum airtime — a client's
    // interpolated y hovering near the ground can no longer strobe Idle↔Jump every frame
    if (worldPos.y > 0.15) { this._air = true; this._airT = 0; }
    else if (this._air && worldPos.y <= 0.04) {
      this._airT += dt;
      if (this._airT >= 0.12) this._air = false;
    }
    // walk hysteresis: commit above 0.6 u/s, release below 0.3 — micro-movement can't chatter
    this._walking = this._walking ? this._speed > 0.3 : this._speed > 0.6;

    const desired = this._air ? 'Jump' : this._walking ? 'Walk' : 'Idle';
    // the cycle ramps instead of snapping: timeScale eases toward the speed-matched rate
    const rateTarget = desired === 'Walk' ? Math.max(0.45, Math.min(1.65, this._speed / 2.25)) : 1;
    this._rate += (rateTarget - this._rate) * Math.min(1, dt * 8);
    this._play(desired, this._rate);
    this._repose(dt);

    // run lean: tip into the direction of travel (facing is +Z; positive X leans the top forward)
    const lean = Math.min(0.13, this._speed * 0.016);
    this.facing.rotation.x += (lean - this.facing.rotation.x) * Math.min(1, dt * 6);

    this._hinge(this.armL, HOLD_LIFT); // weapon held: both arms up, like friendslop's hold pose
    // recoil twitch on the gun arm: a brief kick that decays over ~140 ms
    this._kick = Math.max(0, this._kick - dt * 7);
    this._hinge(this.armR, HOLD_LIFT + this._kick * 0.4);

    this.mouth += (this.mouthTarget - this.mouth) * Math.min(1, dt * 24);
    this._hinge(this.jaw, -this.mouth * MOUTH_OPEN);
    // feedback tints: only touch materials while something is actually decaying
    if (this._flashT > 0) {
      this._flashT = Math.max(0, this._flashT - dt * 5);
      this._applyTints();
    }
  }

  /** Recoil twitch on the gun arm (cosmetic; called where a shot happens, per tab). */
  recoil() {
    if (this.built) this._kick = 1;
  }
}