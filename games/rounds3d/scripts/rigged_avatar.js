// A rigged character avatar: one of the imported GLB rigs (SpaceChad + the four rest-pose
// skeletons) driven by SpaceChad's 84-clip library — the rest-pose rigs' 73 bone names are
// identical to SpaceChad's (verified bone-by-bone at import, POLISH-PLAN §O), so his keyframed
// clips bind on any of them as-is. One animation system, five bodies.
//
// The state machine is the full combat ask (author, 2026-12-17): locomotion (idle/jog with the
// noodle's speed-scaled rate + hysteresis knobs — one feel vocabulary across the roster), a jump
// arc (start → loop → land), an armed pistol idle (this arena always holds a weapon), shoot and
// reload one-shots when standing (while moving the muzzle flash + sound carry it — a full-body
// pose clip mid-jog would freeze the legs and strobe at the 0.42s fire interval), the shield loop
// while the block bubble is up, hit reactions (always — the knockback sells them), a death fall,
// a talking idle when the voice level rises, and the dance loop through the end/draft phases.
//
// Air detection is RELATIVE to the surface underfoot (`groundY`, the sim's floorY — -999 while
// airborne): an absolute y threshold plays the jump pose on every deck (h 0.7–1.4). The noodle
// got the same fix; the value rides an additive `fy` snapshot field (invariant-6 policy: render-
// only, no version bump).
//
// The gun is a child of the `ik_hand_gun` bone — every clip in the library animates that socket
// (locomotion tucks it, death and dance carry it), so the weapon rides the hand through all of
// it. The scene's floating gun node stays the noodle's; the actor hides it while rigged.
//
// Height: every character renders at PLAYER_H. The build measures the rest-pose bounding box and
// scales an inner group so the head lands at 1.6u and the feet at y=0 — "all the same height" is
// a build-time fact, not a promise. The scale lives on a group NO clip track can reach (the
// mixer binds bone names inside the body), so root.position/scale tracks bob and bake without
// fighting the normalization.
//
// Per-player independence: the parsed template is cached per character id (one GLTF parse per
// tab) and cloned with SkeletonUtils (geometry/textures shared); materials clone per player so
// hit-flash and poison tints never leak between wearers.

import * as THREE from 'three';
import { clone as skinClone } from 'three/addons/utils/SkeletonUtils.js';
import { loadSafe } from 'skap/runtime';
import { charById } from './characters.js';
import { PLAYER_H } from './level.js';
import { isRootPositionTrack, flattenToFirstKey, jogTimeScale } from './clip_normalize.js';

const POISON_GREEN = new THREE.Color('#2ee06a');
const HIT_WHITE = new THREE.Color('#ffffff');
const FADE = 0.18; // base-state crossfades: stance swaps read as transitions, not cuts
const AIR_IN = 0.15; // airborne entry delta (noodle's knobs, now ground-relative)
const AIR_OUT = 0.04; // airborne exit delta
const AIR_HOLD = 0.12; // minimum airtime before the exit commits (interp y never strobes)

// parsed-template cache: one loadSafe+parse per character id per tab; players clone from it
const templateCache = new Map();
function template(charId) {
  if (!templateCache.has(charId)) {
    const def = charById(charId);
    const p = loadSafe(def.load, {})
      .then((inst) => {
        if (inst.status !== 'ok') console.warn(`character asset not ok (${charId}):`, inst.problems);
        return inst.root;
      })
      .catch((e) => { templateCache.delete(charId); throw e; });
    templateCache.set(charId, p);
  }
  return templateCache.get(charId);
}

// the shared animation library: { name: { duration, loop, clip } } — extracted from SpaceChad's
// GLB at import time (draum skap import), lossless float32, binds on the whole rigged roster.
// Play-in-place pass (BUG-005): every clip ships a root.position track and the locomotion ones
// bake real root motion into it (jog translates the root 5.09u per cycle) — mixed as-is, the body
// runs away from its authoritative position. clipLib flattens root.position to its first keyframe
// so only the skeleton animates; root.quaternion/scale are constant axis-fix tracks and stay.
let libPromise = null;
function clipLib() {
  libPromise ??= import('../assets/spacechad.clips.js').then((m) => playInPlace(m.clips));
  return libPromise;
}

/** Pure-logic adapter over scripts/clip_normalize.js (unit-gated in tests/clips.test.mjs). */
function playInPlace(lib) {
  for (const entry of Object.values(lib)) {
    if (!entry.clip.tracks.some((t) => isRootPositionTrack(t.name))) continue;
    entry.clip = new THREE.AnimationClip(
      entry.clip.name,
      entry.clip.duration,
      entry.clip.tracks.map((t) => {
        if (!isRootPositionTrack(t.name)) return t;
        const flat = new t.values.constructor(flattenToFirstKey(t.values));
        const nt = new THREE.VectorKeyframeTrack(t.name, t.times, flat);
        nt.setInterpolation(t.getInterpolation());
        return nt;
      }),
    );
  }
  return lib;
}

export class RiggedAvatar {
  /** @param charId one of the 'rigged' entries in characters.js @param colorHex per-slot tint for the ID ring */
  constructor(charId, colorHex = '#4a7bd0') {
    this.charId = charId;
    this.colorHex = colorHex;
    this.root = new THREE.Group();
    this.built = false;
    // animation-feel state — the noodle's knobs, one vocabulary across the roster
    this._prev = new THREE.Vector3();
    this._speed = 0;
    this._air = false;
    this._wasAir = false;
    this._airT = 0; // landing-hysteresis accumulator (noodle semantics)
    this._airEntryT = 0; // time since airborne entry (drives the jump_start window)
    this._walking = false;
    this._rate = 1;
    this.mouth = 0;
    this.mouthTarget = 0;
    this._t = 0;
    this._state = '';
    this._holdUntil = 0; // one-shot expiry (clip-clock seconds)
    this._dead = false;
    this._dance = false;
    this._block = false;
    this._flashT = 0;
    this.poisoned = false;
    this._mats = [];
    this.rawHeight = 0; // pre-normalization rest-pose height (diag: proves the normalization)
  }

  /** Builds this player's clone + mixer. Async: the actor keeps the old avatar until this resolves. */
  async build() {
    const tpl = await template(this.charId);
    this._lib = await clipLib();
    const body = skinClone(tpl); // own skeleton, shared geometry/textures
    // ground + center + normalize: measure the SKINNED rest pose (not the base-geometry box, which
    // ignores bones and left some rigs floating), scale an inner group to PLAYER_H. The offset
    // rides inner.position (pre-scale space), so no clip track ever overwrites it.
    const box = this._restBox(body);
    const h = Math.max(0.01, box.max.y - box.min.y);
    this.rawHeight = h;
    const s = PLAYER_H / h;
    const inner = new THREE.Group();
    inner.scale.setScalar(s);
    inner.position.set(-s * (box.min.x + box.max.x) / 2, -s * box.min.y, -s * (box.min.z + box.max.z) / 2);
    inner.add(body);
    const facing = new THREE.Group(); // run lean tips this; the mixer never writes to it
    facing.add(inner);
    this.root.add(facing);
    this.body = body;
    this.inner = inner;
    this.facing = facing;

    // slot-colour ID ring at the feet: the imported materials carry no tintable names (the
    // cosmetics recipes key on the noodle's), so two players on the same character stay
    // distinguishable by their ring — the spawn pad shows the same colour at their stand-up point
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.3, 0.4, 28),
      new THREE.MeshBasicMaterial({ color: this.colorHex, transparent: true, opacity: 0.75, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    this.ring = ring;
    this.root.add(ring);

    // per-player material clones: flash whitens and poison rims THIS player's body only
    this._mats = [];
    const cloned = new Map();
    body.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      // keep the material's shape: three only draws an array via geometry.groups (the rig lesson)
      const single = !Array.isArray(o.material);
      const mats = single ? [o.material] : o.material;
      const out = mats.map((m) => {
        let c = cloned.get(m);
        if (!c) {
          c = m.clone();
          cloned.set(m, c);
          if (c.emissive) this._mats.push({ mat: c, e: c.emissive.clone(), i: c.emissiveIntensity ?? 1 });
        }
        return c;
      });
      o.material = single ? out[0] : out;
    });

    // mixer on the body: track names are bone names, so they bind as-is on any of the five
    this.mixer = new THREE.AnimationMixer(body);
    this.actions = new Map();
    for (const [name, entry] of Object.entries(this._lib)) {
      const a = this.mixer.clipAction(entry.clip);
      a.setLoop(entry.loop ? THREE.LoopRepeat : THREE.LoopOnce);
      if (!entry.loop) a.clampWhenFinished = true; // a finished one-shot holds its last frame
      this.actions.set(name, a);
    }
    this._takeoffWin = Math.min(0.35, this._lib.jump_start_fit?.duration ?? 0.25);
    await this._attachGun();
    this._setState('pistol_idle_loop_fit', { fade: 0 });
    // idle's root track can lift the body off the floor (the duck floated ~0.26u); pose it once and
    // drop the inner group so the DISPLAYED feet land at y=0, not just the rest-pose ones
    this.mixer.update(0.016);
    this._groundToPose();
    this.built = true;
  }

  /** Drop the inner group so the posed skinned feet sit at y=0 (world == root space at build). */
  _groundToPose() {
    const box = this._skinnedWorldBox();
    if (!box || !Number.isFinite(box.min.y)) return;
    this.inner.position.y -= box.min.y;
  }

  /** World-space skinned AABB of the body in its CURRENT pose (no reparent; reads live matrices). */
  _skinnedWorldBox() {
    const meshes = [];
    this.body.traverse((o) => { if (o.isSkinnedMesh && o.skeleton) meshes.push(o); });
    if (!meshes.length) return null;
    this.body.updateMatrixWorld(true);
    const min = new THREE.Vector3(Infinity, Infinity, Infinity);
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    const v = new THREE.Vector3();
    const vv = new THREE.Vector3();
    const out = new THREE.Vector3();
    const m4 = new THREE.Matrix4();
    try {
      for (const m of meshes) {
        m.skeleton.update();
        const pos = m.geometry.attributes.position;
        const si = m.geometry.attributes.skinIndex;
        const sw = m.geometry.attributes.skinWeight;
        if (!pos || !si || !sw) continue;
        const bm = m.skeleton.boneMatrices;
        const bind = m.bindMatrix;
        const step = Math.max(1, Math.floor(pos.count / 4000));
        for (let i = 0; i < pos.count; i += step) {
          v.fromBufferAttribute(pos, i);
          if (bind) v.applyMatrix4(bind);
          out.set(0, 0, 0);
          for (let b = 0; b < 4; b++) {
            const w = sw.getComponent(i, b);
            if (w <= 0) continue;
            m4.fromArray(bm, si.getComponent(i, b) * 16);
            vv.copy(v).applyMatrix4(m4);
            out.addScaledVector(vv, w);
          }
          if (m.bindMatrixInverse) out.applyMatrix4(m.bindMatrixInverse);
          out.applyMatrix4(m.matrixWorld);
          min.min(out);
          max.max(out);
        }
      }
    } catch {
      return null;
    }
    if (!Number.isFinite(min.y)) return null;
    return new THREE.Box3(min, max);
  }

  /** The weapon rides the gun socket — every clip animates it, so it survives every state.
   *  The skap blaster pistol (assets/gun.asset.js): barrel +Z, origin at the grip top (the fist). */
  async _attachGun() {
    const inst = await loadSafe(() => import('../assets/gun.asset.js'), {});
    if (inst.status !== 'ok') console.warn('gun asset not ok:', inst.problems);
    const gun = inst.root;
    gun.castShadow = true;
    this.gun = gun;
    const socket = this.body.getObjectByName('ik_hand_gun') ?? this.body.getObjectByName('hand_r');
    (socket ?? this.inner).add(gun);
    // The socket's local +Z runs world-UP at rest (measured: gun world dir [0.19, 0.98, 0.03]),
    // so the barrel needs a -90° X tilt to lie along the aim: probe-measured barrel direction
    // [-0.92, 0.19, -0.36] against a facing of [-0.92, -0.38] — forward, slight lift.
    gun.rotation.x = -Math.PI / 2;
    gun.scale.setScalar(1.5); // chunky at third-person distance (the old slab gun was 0.75u long)
    gun.position.set(0, 0.015, 0.03);
  }

  /** Rest-pose AABB in body space, SKINNING AWARE. Box3.setFromObject reads the base geometry and
   *  ignores bones, which anchors some rigs (the duck) above the ground; this samples the skinned
   *  surface through each mesh's skeleton so the feet land where they render. Run at build time with
   *  the skeleton at rest. */
  _restBox(body) {
    const meshes = [];
    body.traverse((o) => { if (o.isSkinnedMesh && o.skeleton) meshes.push(o); });
    if (!meshes.length) return new THREE.Box3().setFromObject(body);
    const holder = new THREE.Object3D();
    holder.add(body);
    holder.updateMatrixWorld(true);
    const min = new THREE.Vector3(Infinity, Infinity, Infinity);
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    const v = new THREE.Vector3();
    const vv = new THREE.Vector3();
    const out = new THREE.Vector3();
    const m4 = new THREE.Matrix4();
    try {
      for (const m of meshes) {
        if (!m.skeleton.boneMatrices) m.skeleton.init();
        m.skeleton.update(); // fills the flat boneMatrices from the rest pose
        const pos = m.geometry.attributes.position;
        const si = m.geometry.attributes.skinIndex;
        const sw = m.geometry.attributes.skinWeight;
        if (!pos || !si || !sw) continue;
        const bm = m.skeleton.boneMatrices;
        const bind = m.bindMatrix; // identity for most glTF rigs, but the shader round-trips it
        const step = Math.max(1, Math.floor(pos.count / 4000)); // dense enough to catch the feet
        for (let i = 0; i < pos.count; i += step) {
          v.fromBufferAttribute(pos, i);
          if (bind) v.applyMatrix4(bind);
          out.set(0, 0, 0);
          for (let b = 0; b < 4; b++) {
            const w = sw.getComponent(i, b);
            if (w <= 0) continue;
            m4.fromArray(bm, si.getComponent(i, b) * 16); // boneMatrices is a flat Float32Array
            vv.copy(v).applyMatrix4(m4);
            out.addScaledVector(vv, w);
          }
          if (m.bindMatrixInverse) out.applyMatrix4(m.bindMatrixInverse);
          min.min(out);
          max.max(out);
        }
      }
    } catch {
      // any skinning surprise: fall through to the base-geometry box below
    }
    holder.remove(body);
    if (!Number.isFinite(min.y)) return new THREE.Box3().setFromObject(body);
    return new THREE.Box3(min, max);
  }

  /** Measured world height of the built body (diag: every character lands at PLAYER_H). */
  measureHeight() {
    if (!this.built) return 0;
    const box = new THREE.Box3().setFromObject(this.body);
    return box.max.y - box.min.y;
  }

  // ---- state machine --------------------------------------------------------------------------------

  /** Crossfade to a state. `fade: 0` cuts (first frame); one-shots set their own hold. */
  _setState(name, { fade = FADE } = {}) {
    const action = this.actions.get(name);
    if (!action) return;
    if (name === this._state) return;
    const cur = this.actions.get(this._state);
    if (cur) cur.fadeOut(fade);
    action.reset().fadeIn(fade).play();
    this._state = name;
  }

  /** A one-shot override: play it, hold for its duration, then fall back to the base state. */
  _oneshot(name, { fade = 0.08 } = {}) {
    if (this._dead && name !== 'death01_fit') return; // death holds the floor
    const entry = this._lib[name];
    const action = this.actions.get(name);
    if (!entry || !action) return;
    const cur = this.actions.get(this._state);
    if (cur && cur !== action) cur.fadeOut(fade);
    action.reset().fadeIn(fade).play();
    this._state = name;
    this._holdUntil = this._t + entry.duration;
  }

  _resolveBase() {
    if (this._dance) return 'dance_loop_fit';
    if (this._block) return 'idle_shield_loop_fit';
    if (this._air) return this._airEntryT < this._takeoffWin ? 'jump_start_fit' : 'jump_loop_fit';
    if (this._walking) return 'jog_fwd_loop_fit';
    if (this.mouth > 0.08) return 'idle_talking_loop_fit';
    return 'pistol_idle_loop_fit'; // armed idle — this arena always holds a weapon
  }

  /**
   * Advance one frame. `worldPos` is the actor's current world position; `groundY` is the
   * surface underfoot (sim floorY, -999 while airborne — the delta is the honest air signal on
   * islands AND decks); `mouthTarget` is the smoothed voice level.
   */
  update(dt, worldPos, mouthTarget = this.mouthTarget, groundY = 0) {
    if (!this.built) return;
    this._t += dt;
    this.mouthTarget = mouthTarget;
    // horizontal speed from our own movement — works identically on authority and client sides
    const moved = Math.hypot(worldPos.x - this._prev.x, worldPos.z - this._prev.z);
    this._prev.copy(worldPos);
    const inst = dt > 0 ? moved / dt : 0;
    this._speed += (inst - this._speed) * Math.min(1, dt * 10); // smooth snapshot steps

    // airborne hysteresis, relative to the surface (the deck fix): enter above AIR_IN, exit
    // below AIR_OUT with a minimum airtime — floorY -999 makes the delta huge mid-flight
    const rel = worldPos.y - groundY;
    if (rel > AIR_IN) {
      if (!this._air) this._airEntryT = 0;
      this._air = true;
      this._airT = 0;
      this._airEntryT += dt;
    } else if (this._air && rel <= AIR_OUT) {
      this._airT += dt;
      if (this._airT >= AIR_HOLD) this._air = false;
    }
    // walk hysteresis: commit above 0.6 u/s, release below 0.3 — micro-movement can't chatter
    this._walking = this._walking ? this._speed > 0.3 : this._speed > 0.6;
    // the voice: smooth the level like the GLB jaw did; the talking idle reads it
    this.mouth += (this.mouthTarget - this.mouth) * Math.min(1, dt * 24);

    // one-shot expiry, then the land one-shot on air exit
    if (this._holdUntil > 0 && this._t >= this._holdUntil && !this._dead) this._holdUntil = 0;
    if (this._wasAir && !this._air && !this._dead) this._oneshot('jump_land_fit', { fade: 0.1 });
    this._wasAir = this._air;

    // desired state: death holds; an active one-shot holds; otherwise the base resolution
    let desired;
    if (this._dead) desired = this._state || 'death01_fit';
    else if (this._holdUntil > 0) desired = this._state;
    else desired = this._resolveBase();
    if (desired && desired !== this._state) this._setState(desired);

    // the jog cycle ramps instead of snapping: timeScale eases toward the stride-matched rate —
    // with root motion flattened (BUG-005) the legs must cycle at the actor's real ground speed
    // or the feet skate; jogTimeScale divides SPEED by the clip's native 5.449 u/s stride.
    const act = this.actions.get(this._state);
    if (act && this._state === 'jog_fwd_loop_fit') {
      const rateTarget = jogTimeScale(this._speed);
      this._rate += (rateTarget - this._rate) * Math.min(1, dt * 8);
      act.timeScale = this._rate;
    } else {
      this._rate = 1;
    }

    // run lean: tip into the direction of travel (facing is +Z; positive X leans the top forward)
    const lean = this._walking && !this._air ? Math.min(0.13, this._speed * 0.016) : 0;
    this.facing.rotation.x += (lean - this.facing.rotation.x) * Math.min(1, dt * 6);

    this.mixer.update(dt);
    // feedback tints: only touch materials while something is actually decaying
    if (this._flashT > 0) {
      this._flashT = Math.max(0, this._flashT - dt * 5);
      this._applyTints();
    }
  }

  _tintC = new THREE.Color();
  _applyTints() {
    const fl = this._flashT;
    for (const rec of this._mats) {
      this._tintC.copy(rec.e);
      let intensity = rec.i;
      if (this.poisoned) {
        this._tintC.lerp(POISON_GREEN, 0.35);
        intensity = Math.max(intensity, 0.35);
      }
      if (fl > 0) {
        this._tintC.lerp(HIT_WHITE, fl * 0.85);
        intensity += fl * 1.2;
      }
      rec.mat.emissive.copy(this._tintC);
      rec.mat.emissiveIntensity = intensity;
    }
  }

  // ---- game-driven events (the sim calls these where the authoritative fact happens) -------------

  /** Shoot pose when standing; while moving the muzzle flash + sound carry it (no leg strobe). */
  playShot() {
    if (!this._walking && !this._air && !this._dead) this._oneshot('pistol_shoot_fit', { fade: 0.06 });
  }

  /** Reload pose when standing (same rule as the shoot pose). */
  playReload() {
    if (!this._walking && !this._air && !this._dead) this._oneshot('pistol_reload_fit', { fade: 0.1 });
  }

  /** Block bubble up/down: the shield loop is the visible state. */
  playBlock(on) {
    this._block = !!on;
  }

  /** Hit reaction — always plays, even mid-jog: the knockback sells it. */
  playHit() {
    this._oneshot('hit_chest_fit', { fade: 0.05 });
  }

  /** Death fall: holds until resetState (respawn / round start). */
  playDeath() {
    if (this._dead) return;
    this._dead = true;
    this._holdUntil = 0;
    this._oneshot('death01_fit', { fade: 0.06 });
  }

  /** Draft/end-phase flourish: everyone still alive dances while the losers pick cards. */
  playDance(on) {
    this._dance = !!on;
  }

  /** Recoil twitch is the noodle's arm-hinge trick; the rigged shoot clip + flash carry it. */
  recoil() {}

  /** White hit-flash pulse (decays over ~200ms) — purely cosmetic feedback, both tabs call it. */
  hitFlash() {
    this._flashT = 1;
  }

  /** Poison rim while poisoned (snapshot `po` bit). */
  setPoisoned(on) {
    if (this.poisoned === !!on) return;
    this.poisoned = !!on;
    this._applyTints();
  }

  /** Skins and hats key on the noodle's material names and 0.4m sphere head; the rigged five are
   *  their own look (POLISH-PLAN §O follow-up: hat prototypes rescaled for the UE head). */
  applyCosmetics(_cos) {}

  /** Respawn / round start: drop every held state and crossfade back to the armed idle. */
  resetState() {
    this._dead = false;
    this._dance = false;
    this._block = false;
    this._holdUntil = 0;
    this._air = false;
    this._wasAir = false;
    this._airT = 0;
    this._airEntryT = 0;
    this._walking = false;
    this._speed = 0;
    this._rate = 1;
    this._setState('pistol_idle_loop_fit', { fade: 0.12 });
  }

  /** Tear down: mixer off, per-player materials freed. Geometry/textures are shared — kept. */
  dispose() {
    if (!this.built) return;
    this.built = false;
    this.mixer?.stopAllAction();
    this.root.removeFromParent();
    for (const rec of this._mats) rec.mat.dispose();
    this.gun?.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.dispose();
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
    });
    this.ring?.geometry.dispose();
    this.ring?.material.dispose();
  }
}