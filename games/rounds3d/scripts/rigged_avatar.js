// A rigged character avatar: one of the imported GLB rigs (SpaceChad, the four rest-pose
// skeletons, and Austrim0) driven by the MERGED animation bank — SpaceChad's 84-clip library as
// the base with the ActionForge bring-along set (austrim0.clips.js, 20 play-in-place clips)
// aliased over the locomotion/idle/jump states. Every rig shares the same 73 bone names (verified
// bone-by-bone at import, POLISH-PLAN §O), so every clip binds on every body. One system, six.
//
// The state machine is TWO CHANNELS (REQ-011, the WOBM blend-tree pattern — see anim_layers.js):
// a BASE channel that always resolves locomotion (idle/jog with the noodle's speed-scaled rate +
// hysteresis knobs — one feel vocabulary across the roster; a jump arc start → loop → land; the
// armed pistol idle; the shield loop while the block bubble is up; a death fall; a talking idle
// when the voice level rises; the dance loop through the end/draft phases) and an OVERLAY channel
// where shoot/reload/hit one-shots ride as upper-body-filtered clips with a weight envelope —
// legs keep cycling through them, they cancel on trigger, and they never freeze or strand the
// base. Hit reactions are always live (the knockback sells them); the gun rides the SKINNED hand
// through every clip, overlay included.
//
// Air detection is RELATIVE to the surface underfoot (`groundY`, the sim's floorY — -999 while
// airborne): an absolute y threshold plays the jump pose on every deck (h 0.7–1.4). The noodle
// got the same fix; the value rides an additive `fy` snapshot field (invariant-6 policy: render-
// only, no version bump).
//
// The gun is parented to the SKINNED hand (`hand_r`), solved upright at build (`_tuneGunToHand`,
// BUG-019): the old `ik_hand_gun` IK control bone desynced from the skinned hand under the
// shoot/reload overlays, rolling the gun upside-down and floating it off the hand. The scene's
// floating gun node stays the noodle's; the actor hides it while rigged.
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
import { isRootPositionTrack, flattenToFirstKey, jogTimeScale, isPositionTrack, scaleValues, rescaleFactor, SC_LIB_HEIGHT, AF_LIB_HEIGHT } from './clip_normalize.js';
import { OverlayChannel, resolveBaseState, landHandoff, upperBodyTrackList, withoutBoneTracks, OVERLAY_FADE, LOCOMOTION_GAIT, gaitFromMoveDir } from '../vendor/features/anim-layers/index.js';

const POISON_GREEN = new THREE.Color('#2ee06a');
const FADE = 0.12; // base-state crossfades: quick blends, not cuts — a stop reads settled inside the decel window
const AIR_IN = 0.15; // airborne entry delta (noodle's knobs, now ground-relative)
const AIR_OUT = 0.04; // airborne exit delta
const AIR_HOLD = 0.12; // minimum airtime before the exit commits (interp y never strobes)
// The landing crouch is an impact beat, not a freeze: a MOVING landing hands the base back to
// the resolver after this window so the legs resume the jog instead of sliding in the crouch
// (playtest #7). A landing that stops still plays the full crouch — see landHandoff().
const LAND_IMPACT = 0.26;
// REQ-011 overlay channel: the one-shots that ride the base instead of replacing it. Filtered to
// above-waist tracks at build (anim_layers.js); fade windows live there too (OVERLAY_FADE).
const OVERLAY_CLIPS = ['pistol_shoot_fit', 'pistol_reload_fit', 'hit_chest_fit'];
// BUG-020: gun overlays must not twist the torso. The body's facing yaw tracks the aim
// (rotation.y), so the shoot/reload poses' spine_02/spine_03 twist reads as "turning sideways
// off the target" mid-combat. Strip the upper-spine tracks from the GUN overlays only — the hit
// flinch keeps its torso (a momentary impact reaction, not a sustained aim state). The base
// channel still plays the full-body originals, so the torso comes through from the base while the
// arms + ik_hand_gun socket (the gun's parent) keep the shot pose.
const OVERLAYS_STRIP_TORSO = new Set(['pistol_shoot_fit', 'pistol_reload_fit']);
const TORSO_BONES = ['spine_02', 'spine_03'];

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

// the shared animation bank: { name: { duration, loop, clip } }. Base = SpaceChad's 84-clip
// library (extracted at import, lossless float32). Play-in-place pass (BUG-005): SpaceChad's
// locomotion clips bake real root motion into root.position (jog translates the root 5.09u per
// cycle) — mixed as-is the body runs away from its authoritative position — so clipLib flattens
// root.position to its first keyframe. The ActionForge bring-along set (austrim0.clips.js, also
// play-in-place at export) then aliases over the locomotion/idle/jump states for the WHOLE roster
// (option B, 2026-12-19); SpaceChad stays the base for everything the set lacks (death/dance/
// shield/talking/shoot/reload/hit). AF_ALIAS maps state name -> [ActionForge clip, loop]; the loop
// flag overrides the import tool's name-guessed false (locomotion cycles, one-shots don't). The
// jump is special-cased in _resolveBase: the baked takeoff->air->landing arc plays as ONE state.
const AF_IDLE_CLIP = 'pistol idle_fit';
const AF_JOG_CLIP = 'pistol run_fit';
const AF_JUMP_CLIP = 'pistol jump_fit_2'; // 0.80s baked takeoff->air->landing arc ~= the 0.76s airtime
// state-machine name -> [ActionForge clip, loop]
const AF_ALIAS = [
  ['pistol_idle_loop_fit', AF_IDLE_CLIP, true],
  ['jog_fwd_loop_fit', AF_JOG_CLIP, true],
  // Directional locomotion (BUG-018): the ActionForge pack ships back/strafe cycles the resolver
  // never reached — the character faces the AIM, so moving sideways/backward used to play the
  // forward run. strafe_r/strafe_l map to the pack's two strafe takes; if a playtest shows one
  // side moonwalking, swap the two clip names below (the mapping is the only guess here).
  ['jog_back_loop_fit', 'pistol run backward_fit', true],
  ['jog_strafe_r_loop_fit', 'pistol strafe_fit', true],
  ['jog_strafe_l_loop_fit', 'pistol strafe_fit_2', true],
];
// Base states that cycle the legs with ground speed — the stride-matched timeScale ramp (below)
// applies to all of them, not just the forward jog, or a strafe/back cycle skates at speed.
const LOCOMOTION_STATES = new Set(Object.values(LOCOMOTION_GAIT));
let libPromise = null;
function clipLib() {
  libPromise ??= Promise.all([
    import('../assets/spacechad.clips.js'),
    import('../assets/import/austrim0.clips.js').catch(() => null), // optional: SpaceChad-only if absent
  ]).then(([sc, af]) => {
    const lib = playInPlace(sc.clips); // BUG-005: flatten SpaceChad's baked root motion
    // BUG-014: tag each entry with its source rig's rest height so build() can rescale
    // cross-family clips into the playing rig's bone space. SpaceChad's library was fit to
    // the ~1.8m rig; the ActionForge bring-along to Austrim0's ~0.95m rig.
    for (const e of Object.values(lib)) e.srcH = SC_LIB_HEIGHT;
    const afc = af?.clips;
    if (afc) {
      for (const [state, clipName, loop] of AF_ALIAS) {
        const e = afc[clipName];
        if (e) lib[state] = { duration: e.duration, loop, clip: e.clip, srcH: AF_LIB_HEIGHT };
      }
      // register the jump arc under a stable state name the resolver can target
      const j = afc[AF_JUMP_CLIP];
      if (j) lib[AF_JUMP_CLIP] = { duration: j.duration, loop: false, clip: j.clip, srcH: AF_LIB_HEIGHT };
    }
    return lib;
  });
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

/** BUG-014: rescale one clip's POSITION tracks into `f`-scaled bone space. Quaternion/scale
 *  tracks are unit-free and pass through by reference; only .position tracks get new scaled
 *  arrays, so the allocation is bounded to translation data. Mirrors playInPlace's rebuild. */
function scalePositionTracks(clip, f) {
  return new THREE.AnimationClip(clip.name, clip.duration, clip.tracks.map((t) => {
    if (!isPositionTrack(t.name)) return t;
    const scaled = new t.values.constructor(scaleValues(t.values, f));
    const nt = new THREE.VectorKeyframeTrack(t.name, t.times, scaled);
    nt.setInterpolation(t.getInterpolation());
    return nt;
  }));
}

/** BUG-014: per-avatar view of the shared clip bank. The roster spans two rig-scale families
 *  (five ~1.8m rigs + Austrim0's ~0.95m one) and clip position tracks are authored in their
 *  SOURCE rig's units, so a cross-family clip must be rescaled by (own rig height / source rig
 *  height) or the gun socket lands above the head (SC clip on Austrim0) / at the waist (AF clip
 *  on the 1.8m rigs). Same-family and position-track-free entries pass through by reference —
 *  the shared bank is never mutated. Pure math lives in clip_normalize.js (unit-gated). */
function rescaleLibFor(shared, rigH) {
  const out = {};
  for (const [name, e] of Object.entries(shared)) {
    const srcH = e.srcH ?? rigH;
    const f = rescaleFactor(rigH, srcH);
    const hasPos = e.clip.tracks.some((t) => isPositionTrack(t.name));
    out[name] = (Math.abs(f - 1) < 1e-3 || !hasPos)
      ? e
      : { duration: e.duration, loop: e.loop, srcH, clip: scalePositionTracks(e.clip, f) };
  }
  return out;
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
    this._mdirX = 0; // smoothed world move direction — the gait input (fwd/back/strafe vs facing)
    this._mdirZ = 0;
    this._gait = 'fwd'; // 'fwd' | 'back' | 'strafe_l' | 'strafe_r'
    this._facingYaw = 0; // last facing yaw handed to update() (the actor's rotation.y)
    this.mouth = 0;
    this.mouthTarget = 0;
    this._t = 0;
    this._state = ''; // the BASE channel's state — overlays never write it (REQ-011)
    this._baseHoldUntil = 0; // base one-shot (landing) expiry, in clip clock seconds
    this._landT0 = 0; // when the landing one-shot fired — impact-beat reference for landHandoff
    this._channel = new OverlayChannel(); // overlay one-shots: pure lifecycle (anim_layers.js)
    this._overlayAction = null; // the THREE action the envelope currently drives
    this._fading = []; // cancelled overlays finishing their crossfade-out before stop()
    this.shotMovingCount = 0; // gate mirror: overlays triggered while moving (the un-gated path)
    this.freezeViolations = 0; // gate tripwire: a one-shot clip ever became the base state
    this._dead = false;
    this._dance = false;
    this._block = false;
    this._flashT = 0;
    this._flashC = new THREE.Color(1, 1, 1); // per-instance: hitFlash() retints per call (win wash = gold)
    this._flashRate = 5; // decay speed; hitFlash(rate) slows it for the round-win wash
    this._flashBody = 0; // diffuse-channel lerp amount (0 = emissive-only hit flash; wash sets it)
    this._bodyWashed = false; // a wash is carrying base-albedo captures that must be restored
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

    // BUG-014: this rig's bone-space scale may differ from a clip's source rig (two families
    // in the roster). Rescale this avatar's view of the shared bank so cross-family clips park
    // the gun socket in THIS rig's hand space instead of above the head / at the waist. Runs
    // before the mixer + overlay actions are built from this._lib below.
    this._lib = rescaleLibFor(this._lib, this.rawHeight);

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
    // The ActionForge jump arc (option B): when the merged bank carries it, the resolver maps the
    // airborne jump states onto this single baked takeoff->air->landing clip (see _resolveBase).
    this._afJump = this.actions.has(AF_JUMP_CLIP) ? AF_JUMP_CLIP : null;
    // REQ-011 overlay actions: above-waist-filtered COPIES of the one-shot clips (the shared
    // lib stays untouched — the base channel keeps the full-body originals). Lower-body tracks
    // stripped, the legs pass through from the base at any overlay weight (anim_layers.js).
    this._overlayActions = new Map();
    for (const name of OVERLAY_CLIPS) {
      const entry = this._lib[name];
      if (!entry) continue;
      let tracks = upperBodyTrackList(entry.clip.tracks);
      if (OVERLAYS_STRIP_TORSO.has(name)) tracks = withoutBoneTracks(tracks, TORSO_BONES);
      // a distinct clip object even when nothing was stripped, so the overlay action can never
      // alias the base channel's action for the same clip
      const clip = new THREE.AnimationClip(entry.clip.name, entry.clip.duration, tracks);
      const a = this.mixer.clipAction(clip);
      a.setLoop(THREE.LoopOnce);
      this._overlayActions.set(name, a);
    }
    this._takeoffWin = Math.min(0.35, this._lib.jump_start_fit?.duration ?? 0.25);
    await this._attachGun();
    this._setState('pistol_idle_loop_fit', { fade: 0 });
    // idle's root track can lift the body off the floor (the duck floated ~0.26u); pose it once and
    // drop the inner group so the DISPLAYED feet land at y=0, not just the rest-pose ones
    this.mixer.update(0.016);
    this._groundToPose();
    this._tuneGunToHand(); // weapon rides the SKINNED hand, not the IK control bone (BUG-019)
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

  /** Loads the weapon and parks it on the gun socket as a TEMPORARY anchor — `_tuneGunToHand`
   *  (run from build once the idle pose is sampled) re-parents it onto the skinned hand. The skap
   *  blaster pistol (assets/gun.asset.js): barrel +Z, origin at the grip top (the fist). */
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

  /** Re-parent the weapon onto the SKINNED hand (`hand_r`) and bake an upright grip — BUG-019.
   *  `ik_hand_gun` is an IK *control* bone on its own hierarchy (`ik_hand_root <- root`), never
   *  part of the arm that skinning deforms; the runtime doesn't solve the rig's IK, and the
   *  shoot/reload overlays drive the control bone's tracks separately from the arm's, so a gun
   *  parented to it both rolls upside-down (the static -90° X tilt + socket frame) and drifts off
   *  the hand mid-one-shot (probe: socket rose to y≈1.37 while hand_r fell to y≈1.17). Parenting to
   *  `hand_r` — the bone the fist is skinned to — keeps the weapon in the grip through every clip.
   *  The local transform is solved ONCE here, in the sampled idle pose: keep the socket's aim
   *  (barrel) direction, roll the gun upright (world-up), and hold the grip at the socket's current
   *  world point. The hand's idle frame is rig-independent (the solved quaternion matches across
   *  the roster) but the grip offset is not, so it's solved per-rig, not hardcoded. */
  _tuneGunToHand() {
    const gun = this.gun;
    if (!gun) return;
    const hand = this.body.getObjectByName('hand_r');
    if (!hand) return; // no skinned hand on this rig: leave the gun on its socket anchor
    gun.updateWorldMatrix(true, false);
    hand.updateWorldMatrix(true, false);
    const Mgun = gun.matrixWorld.clone();
    const Mhand = hand.matrixWorld.clone();
    // desired world orientation: barrel along the socket's current aim, rolled upright (world-up)
    const zA = new THREE.Vector3(Mgun.elements[8], Mgun.elements[9], Mgun.elements[10]).normalize();
    const upW = new THREE.Vector3(0, 1, 0);
    const yA = upW.clone().sub(zA.clone().multiplyScalar(upW.dot(zA))).normalize();
    const xA = new THREE.Vector3().crossVectors(yA, zA);
    const qDesired = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xA, yA, zA));
    const posDesired = new THREE.Vector3().setFromMatrixPosition(Mgun); // grip stays where the socket holds it
    const scaleCur = new THREE.Vector3().setFromMatrixScale(Mgun); // preserve the gun's world scale
    const Mlocal = Mhand.clone().invert().multiply(new THREE.Matrix4().compose(posDesired, qDesired, scaleCur));
    hand.add(gun);
    const pL = new THREE.Vector3();
    const qL = new THREE.Quaternion();
    const sL = new THREE.Vector3();
    Mlocal.decompose(pL, qL, sL);
    gun.position.copy(pL);
    gun.quaternion.copy(qL);
    gun.scale.copy(sL);
  }

  /** World-space muzzle tip — the business end of the barrel — or null when no rigged weapon is
   *  built. The authority spawns rounds HERE (not the body center) so projectiles visibly leave the
   *  weapon the player is holding (author playtest 2026-12-19: "projectiles ... come out of center
   *  of player mesh"). Asset-local barrel end is [0, 0.028, 0.285] (assets/gun.asset.js: the muzzle
   *  brake protrudes past the slide); matrixWorld carries the hand-bone pose + the 1.5 build scale.
   *  Gated on `built` so a disposed avatar (gun detached) never reports a stale muzzle. */
  muzzleWorld() {
    if (!this.built || !this.gun) return null;
    this.gun.updateWorldMatrix(true, false);
    const e = this.gun.matrixWorld.elements;
    const LY = 0.028, LZ = 0.285; // asset-local muzzle tip (barrel end), see assets/gun.asset.js
    return [
      e[12] + e[4] * LY + e[8] * LZ,
      e[13] + e[5] * LY + e[9] * LZ,
      e[14] + e[6] * LY + e[10] * LZ,
    ];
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

  /** Crossfade to a state. `fade: 0` cuts (first frame); base one-shots set their own hold.
   *  REQ-011: only the BASE channel calls this — overlay one-shots never write `_state`. */
  _setState(name, { fade = FADE } = {}) {
    const action = this.actions.get(name);
    if (!action) return;
    if (name === this._state) return;
    const cur = this.actions.get(this._state);
    if (cur) cur.fadeOut(fade);
    action.reset().fadeIn(fade).play();
    this._state = name;
  }

  /** A BASE one-shot (the landing crouch): play it, hold for its duration, then the resolver
   *  takes over again. Full-body by design — a landing needs the legs. Shoot/reload/hit do NOT
   *  go through here; they ride the overlay channel instead (REQ-011). */
  _baseOneShot(name, { fade = 0.08 } = {}) {
    if (this._dead) return; // death holds the floor
    const entry = this._lib[name];
    const action = this.actions.get(name);
    if (!entry || !action) return;
    const cur = this.actions.get(this._state);
    if (cur && cur !== action) cur.fadeOut(fade);
    action.reset().fadeIn(fade).play();
    this._state = name;
    this._baseHoldUntil = this._t + entry.duration;
  }

  /** An OVERLAY one-shot (REQ-011): fires on the channel and rides whatever the base is doing —
   *  the upper-body-filtered clip gets a weight envelope while the base keeps playing at weight
   *  1, so the legs never freeze and nothing strands (the envelope owns the lifecycle; the old
   *  `_holdUntil`-blocks-the-resolver mechanism is gone). Cancel-on-trigger: a different clip
   *  crossfades the outgoing action out; the same clip resets and restarts its envelope. */
  _overlay(name, { fadeIn, fadeOut } = {}) {
    if (!this.built || this._dead) return; // death holds the floor
    const action = this._overlayActions?.get(name);
    const entry = this._lib[name];
    if (!action || !entry) return;
    const prev = this._overlayAction;
    const [defIn, defOut] = OVERLAY_FADE[name] ?? [0.06, 0.1];
    this._channel.trigger(name, this._t, {
      dur: entry.duration,
      fadeIn: fadeIn ?? defIn,
      fadeOut: fadeOut ?? defOut,
    });
    if (prev && prev !== action) {
      prev.fadeOut(0.06); // cancel the outgoing overlay cleanly
      this._fading.push({ action: prev, until: this._t + 0.1 });
    }
    action.reset().play(); // reset() reclaims any fade interpolant — same-clip retrigger is safe
    action.weight = 0; // the envelope owns the weight from the next sample on
    this._overlayAction = action;
    // gate mirror: the un-gated path — an overlay firing while the avatar is moving
    if (this._walking || this._air) this.shotMovingCount += 1;
  }

  /** The base resolver (anim_layers.js, pure + unit-gated): locomotion flags only — the overlay
   *  channel is structurally invisible to it, which is the no-leg-freeze property. Option B: when
   *  the merged bank carries the ActionForge jump arc, the airborne jump states map onto that one
   *  baked takeoff->air->landing clip (a single state — no start/loop/land trio to desync). */
  _resolveBase() {
    const s = resolveBaseState({
      dance: this._dance,
      block: this._block,
      air: this._air,
      airEntryT: this._airEntryT,
      takeoffWin: this._takeoffWin,
      walking: this._walking,
      gait: this._gait,
      mouth: this.mouth,
    });
    if (this._afJump && (s === 'jump_start_fit' || s === 'jump_loop_fit')) return this._afJump;
    return s;
  }

  /**
   * Advance one frame. `worldPos` is the actor's current world position; `groundY` is the
   * surface underfoot (sim floorY, -999 while airborne — the delta is the honest air signal on
   * islands AND decks); `mouthTarget` is the smoothed voice level.
   */
  update(dt, worldPos, mouthTarget = this.mouthTarget, groundY = 0, yaw = this._facingYaw) {
    if (!this.built) return;
    this._t += dt;
    this.mouthTarget = mouthTarget;
    this._facingYaw = yaw;
    // horizontal speed from our own movement — works identically on authority and client sides
    const dx = worldPos.x - this._prev.x;
    const dz = worldPos.z - this._prev.z;
    const moved = Math.hypot(dx, dz);
    this._prev.copy(worldPos);
    const inst = dt > 0 ? moved / dt : 0;
    // stride smoothing, asymmetric: normal rate while moving, but when the instantaneous speed
    // collapses below walking pace (keys up / snapshot frozen) decay ~2x faster so the run hands
    // back to idle INSIDE the decel window instead of trailing it (the "stop plays too long" fix)
    const smooth = inst < 0.5 ? 22 : 10;
    this._speed += (inst - this._speed) * Math.min(1, dt * smooth);
    // smoothed world move direction for the gait; held when nearly stopped so a decel never flickers
    if (moved > 1e-5 && dt > 0) {
      const k = Math.min(1, dt * 10);
      this._mdirX += (dx / moved - this._mdirX) * k;
      this._mdirZ += (dz / moved - this._mdirZ) * k;
    }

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
    // gait: which directional cycle to play — smoothed move direction vs facing yaw. The character
    // faces the AIM, so this is what makes strafing / backpedalling read instead of always forward.
    // The sign convention lives pure + unit-gated in anim_layers.js (gaitFromMoveDir).
    this._gait = gaitFromMoveDir(this._mdirX, this._mdirZ, this._facingYaw, this._walking, this._gait);
    // the voice: smooth the level like the GLB jaw did; the talking idle reads it
    this.mouth += (this.mouthTarget - this.mouth) * Math.min(1, dt * 24);

    // overlay channel: sample the envelope. Expiry stops the action (self-terminating — the
    // envelope owns the lifecycle, nothing strands); cancelled overlays finish their fade-out
    const env = this._channel.sample(this._t);
    if (env === null) {
      if (this._overlayAction) { this._overlayAction.stop(); this._overlayAction = null; }
    } else if (this._overlayAction) {
      this._overlayAction.weight = env;
    }
    for (let i = this._fading.length - 1; i >= 0; i--) {
      if (this._t >= this._fading[i].until) {
        this._fading[i].action.stop();
        this._fading.splice(i, 1);
      }
    }

    // landing on air exit. With the ActionForge jump arc active, its baked landing crouch is
    // already part of the arc (option B), so the resolver takes over directly — no separate
    // SpaceChad landing one-shot (that would be a double crouch). Without the arc, the old BASE
    // one-shot stands (full-body: a landing needs the legs).
    if (this._wasAir && !this._air && !this._dead && !this._afJump) {
      this._landT0 = this._t; // impact-beat reference so a moving landing hands back fast
      this._baseOneShot('jump_land_fit', { fade: 0.1 });
    }
    this._wasAir = this._air;

    // desired base state: death holds; a base one-shot holds until it expires; otherwise the
    // resolver. Overlays are NOT an input here — that separation is the no-leg-freeze property.
    let desired;
    if (this._dead) desired = this._state || 'death01_fit';
    else if (this._baseHoldUntil > 0 && this._t < this._baseHoldUntil) {
      // a held one-shot holds — UNLESS it's the landing crouch and the player is moving, in
      // which case the resolver takes over after the impact beat so the legs never slide (REQ-011)
      desired = landHandoff(this._state, this._walking, this._t - this._landT0, LAND_IMPACT)
        ? this._resolveBase()
        : this._state;
    } else desired = this._resolveBase();
    if (desired && desired !== this._state) this._setState(desired);
    // gate tripwire (REQ-011): a one-shot clip name as the base state IS the leg freeze —
    // it must never happen again; the harness asserts this counter stays 0
    if (OVERLAY_CLIPS.includes(this._state)) this.freezeViolations += 1;

    // the jog cycle ramps instead of snapping: timeScale eases toward the stride-matched rate —
    // with root motion flattened (BUG-005) the legs must cycle at the actor's real ground speed
    // or the feet skate; jogTimeScale divides SPEED by the clip's native 5.449 u/s stride.
    const act = this.actions.get(this._state);
    if (act && LOCOMOTION_STATES.has(this._state)) {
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
      this._flashT = Math.max(0, this._flashT - dt * this._flashRate);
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
        this._tintC.lerp(this._flashC, fl * 0.85);
        intensity += fl * 1.2;
        // wash-only diffuse channel: lerp FROM the captured base every frame (never accumulate)
        if (this._flashBody > 0 && rec.c) rec.mat.color.copy(rec.c).lerp(this._flashC, fl * this._flashBody);
      } else if (this._bodyWashed && rec.c) {
        rec.mat.color.copy(rec.c); // flash ended — hand the base albedo back
      }
      rec.mat.emissive.copy(this._tintC);
      rec.mat.emissiveIntensity = intensity;
    }
    if (fl === 0) this._bodyWashed = false;
  }

  // ---- game-driven events (the sim calls these where the authoritative fact happens) -------------

  /** Shoot pose — now ungated (REQ-011): the upper-body overlay rides whatever the legs are
   *  doing, so firing mid-run is the run+gun blend the author asked for. While moving the muzzle
   *  flash + sound still carry it; the overlay adds the pose on top. */
  playShot() {
    this._overlay('pistol_shoot_fit');
  }

  /** Reload pose — ungated with the same rule as shooting (REQ-011): the reload overlay rides
   *  locomotion instead of demanding a standstill. */
  playReload() {
    this._overlay('pistol_reload_fit');
  }

  /** Block bubble up/down: the shield loop is the visible state. */
  playBlock(on) {
    this._block = !!on;
  }

  /** Hit reaction — always plays, even mid-jog: the knockback sells it. REQ-011: it rides the
   *  overlay channel now (above-waist flinch), so the legs keep running through the hit. */
  playHit() {
    this._overlay('hit_chest_fit');
  }

  /** Death fall: holds until resetState (respawn / round start). The overlay channel is cleared
   *  — death owns the body fully, no flinch rides on top of the fall. */
  playDeath() {
    if (this._dead) return;
    this._dead = true;
    this._baseHoldUntil = 0;
    this._channel.clear();
    if (this._overlayAction) { this._overlayAction.stop(); this._overlayAction = null; }
    this._fading.length = 0;
    this._setState('death01_fit', { fade: 0.06 });
  }

  /** Draft/end-phase flourish: everyone still alive dances while the losers pick cards. */
  playDance(on) {
    this._dance = !!on;
  }

  /** Recoil twitch is the noodle's arm-hinge trick; the rigged shoot clip + flash carry it. */
  recoil() {}

  /** Feedback pulse: white hit-flash by default, or a custom colour (the round-win wash passes
   *  gold) at a custom decay rate. The colour RESETS per call — a wash never leaks into the
   *  next hit flash. `bodyLerp > 0` also tints the DIFFUSE channel toward the flash colour —
   *  emissive alone rolls off to warm white under the bright uniform light, so a gold wash
   *  needs the albedo to actually read as gold. Base albedos are captured lazily at wash time
   *  (the colour then = the current base, no build-order tinting to worry about) and restored
   *  when the flash ends. Purely cosmetic, both tabs call it. */
  hitFlash(color, rate = 5, bodyLerp = 0) {
    this._flashT = 1;
    this._flashC.set(color ?? '#ffffff');
    this._flashRate = rate;
    this._flashBody = bodyLerp;
    if (bodyLerp > 0) {
      for (const rec of this._mats) if (!rec.c) rec.c = rec.mat.color.clone();
      this._bodyWashed = true;
    }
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

  /** Respawn / round start: drop every held state and crossfade back to the armed idle. The
   *  overlay channel is cleared too (BUG-008 discipline: a fresh spawn inherits nothing — no
   *  death pose, no stranded one-shot envelope). */
  resetState() {
    this._dead = false;
    this._dance = false;
    this._block = false;
    this._baseHoldUntil = 0;
    this._channel.clear();
    if (this._overlayAction) { this._overlayAction.stop(); this._overlayAction = null; }
    this._fading.length = 0;
    this._air = false;
    this._wasAir = false;
    this._airT = 0;
    this._airEntryT = 0;
    this._walking = false;
    this._speed = 0;
    this._rate = 1;
    this._setState('pistol_idle_loop_fit', { fade: 0.12 });
  }

  /** REQ-011 gate mirror (render-only, invariant-6): what the harness reads to prove the
   *  layering — base state, active overlay, overlays fired while moving, freeze tripwire. `air`
   *  lets a harness wait for the avatar to be grounded without hard-coding jump-state names (the
   *  ActionForge arc replaced jump_start/loop with one clip, option B). */
  get animDiag() {
    return {
      base: this._state || null,
      overlay: this._channel?.current?.name ?? null,
      shotMoving: this.shotMovingCount,
      freeze: this.freezeViolations,
      air: this._air,
    };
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