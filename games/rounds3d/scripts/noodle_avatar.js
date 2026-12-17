// The noodle player avatar: the rounds3d character as a skap asset (assets/noodle.asset.js) — a sphere
// head with a little face, a jacket torso and four noodle limbs. Same job as the GLB RigAvatar in
// avatar.js (kept as the archive rig): clips for idle/walk/jump, driven bones for the weapon-hold
// arms and recoil, per-player tinting from the cosmetics catalogue, hats on the head bone, hit-flash
// and poison tints — and the voice.
//
// Talk: Pac-Man, friendslop-template style. The asset's head splits into a cranium lid (skinned to
// the `jaw` bone) over a jawbowl; this class smooths the voice level exactly like the GLB rig
// smoothed its jaw (dt*24) and hinges the lid open with it, so push-to-talk reads as the noodle
// opening its mouth like Pac-Man on every tab that hears it. Hats ride the lid with it.
//
// Each player builds its own instance (loadSafe re-runs build() against the cached module), so tints,
// hats and mouth stretches never leak between players.

import * as THREE from 'three';
import { loadSafe } from 'skap/runtime';
import { SKINS } from './cosmetics.js';

const HINGE_AXIS = new THREE.Vector3(1, 0, 0);
const SPIN = new THREE.Quaternion();
const HOLD_LIFT = -1.15; // both arms forward-up: this arena's players always hold a weapon
const MOUTH_OPEN = 0.5; // radians of cranium-lid travel at full voice level (the GLB rig's number)
const POISON_GREEN = new THREE.Color('#2ee06a');

/** One noodle player: baked clips + runtime-driven bones and mouth on top of whatever the mixer wrote. */
export class NoodleAvatar {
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
    this.color = new THREE.Color(this.colorHex);
    this.matsByName = new Map(); // cloned materials by source name — skins re-tint these
    this.hatGroup = null;
  }

  /** Builds this player's noodle + mixer. Async: the actor stays hidden until it resolves. */
  async build() {
    // loadSafe re-runs build() per call against the cached module: one skeleton + one set of
    // materials per player, with the same runtime checks the skap CLI runs.
    const inst = await loadSafe(() => import('../assets/noodle.asset.js'), {});
    if (inst.status !== 'ok') console.warn('noodle asset not ok:', inst.problems);
    const body = inst.root;
    this.color = new THREE.Color(this.colorHex);
    // One clone per SOURCE material, shared by every mesh that carries it: the asset reuses one
    // instance across head/arms/legs, so cloning per mesh would leave matsByName pointing at the
    // last clone only and cosmetics would re-tint a single limb instead of the whole noodle.
    const cloned = new Map();
    const tinted = (m) => {
      let c = cloned.get(m);
      if (!c) {
        c = this._tint(m);
        cloned.set(m, c);
      }
      return c;
    };
    body.traverse((o) => {
      if (!o.isMesh) return;
      // keep the material's shape: three only draws an array via geometry.groups, so a single
      // material must stay single — wrapping it in an array makes the mesh vanish silently
      const single = !Array.isArray(o.material);
      const mats = single ? [o.material] : o.material;
      const out = mats.map(tinted);
      o.material = single ? out[0] : out;
    });
    // the asset faces local +Z and stands on y = 0, like the GLB rig: origin stays at the feet
    const facing = new THREE.Group();
    facing.add(body);
    this.root.add(facing);
    this.facing = facing; // run lean tips this group; the mixer never writes to it

    this.mixer = new THREE.AnimationMixer(body);
    this.actions = new Map();
    const clips = inst.asset.bake(['idle', 'walk', 'sprint', 'crouch', 'jump', 'hold']);
    for (const clip of clips) this.actions.set(clip.name.split('|').at(-1) ?? clip.name, this.mixer.clipAction(clip));
    this.current = '';
    this._play('idle');

    const bone = (name) => body.getObjectByName(name);
    const driven = (name) => {
      const b = bone(name);
      return b ? { bone: b, posed: b.quaternion.clone() } : undefined;
    };
    this.armL = driven('arm-l');
    this.armR = driven('arm-r');
    // the voice: the jaw hinge opens the cranium lid like Pac-Man (the GLB rig's pattern)
    this.jaw = driven('jaw');
    this.driven = [this.armL, this.armR, this.jaw].filter(Boolean);
    // hats ride the lid, not the fixed bowl
    this.hatBone = bone('jaw');
    // materials for feedback tints (hit flash whitens everything; poison rims the jacket/body)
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
    this._flashC = new THREE.Color(1, 1, 1); // per-instance: hitFlash() retints per call (win wash = gold)
    this._flashRate = 5; // decay speed; hitFlash(rate) slows it for the round-win wash
    this._flashBody = 0; // diffuse-channel lerp amount (0 = emissive-only hit flash; wash sets it)
    this._bodyWashed = false; // a wash is carrying base-albedo captures that must be restored
    this.built = true;
  }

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
        this._tintC.lerp(this._flashC, fl * 0.9);
        intensity += fl * 1.4;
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

  /** Per-player tint, same recipe the GLB rig uses: jacket/body take the color, nose lightens,
   *  mouth takes its complement so the open mouth reads inside the face. */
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
    if (cos?.hat && this.hatBone) {
      this.hatGroup = makeHat(cos.hat).clone();
      // the jaw bone's +Y runs up the cranium lid; sit the hat on the crown so it rides lid motion
      this.hatGroup.position.set(0, 0.42, 0);
      this.hatBone.add(this.hatGroup);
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
   *  our offsets from compounding frame over frame. */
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
   * clips), `mouthTarget` is the smoothed voice level, `groundY` the surface underfoot (the sim's
   * floorY — -999 while airborne; the air check is RELATIVE to it, or standing on a deck
   * (h 0.7–1.4) would read as permanently airborne).
   */
  update(dt, worldPos, mouthTarget = this.mouthTarget, groundY = 0) {
    if (!this.built) return;
    this.mouthTarget = mouthTarget;
    // horizontal speed from our own movement — works identically on authority and client sides
    const moved = Math.hypot(worldPos.x - this._prev.x, worldPos.z - this._prev.z);
    this._prev.copy(worldPos);
    const inst = dt > 0 ? moved / dt : 0;
    this._speed += (inst - this._speed) * Math.min(1, dt * 10); // smooth snapshot steps

    // airborne hysteresis, relative to the surface: enter above 0.15u, exit below 0.04u with a
    // minimum airtime — a client's interpolated y hovering near the ground can no longer strobe
    // Idle↔Jump every frame, and decks no longer masquerade as flights
    const rel = worldPos.y - groundY;
    if (rel > 0.15) { this._air = true; this._airT = 0; }
    else if (this._air && rel <= 0.04) {
      this._airT += dt;
      if (this._airT >= 0.12) this._air = false;
    }
    // walk hysteresis: commit above 0.6 u/s, release below 0.3 — micro-movement can't chatter
    this._walking = this._walking ? this._speed > 0.3 : this._speed > 0.6;

    const desired = this._air ? 'jump' : this._walking ? 'walk' : 'idle';
    // the cycle ramps instead of snapping: timeScale eases toward the speed-matched rate
    const rateTarget = desired === 'walk' ? Math.max(0.45, Math.min(1.65, this._speed / 2.25)) : 1;
    this._rate += (rateTarget - this._rate) * Math.min(1, dt * 8);
    this._play(desired, this._rate);
    this._repose(dt);

    // run lean: tip into the direction of travel (facing is +Z; positive X leans the top forward)
    const lean = Math.min(0.13, this._speed * 0.016);
    this.facing.rotation.x += (lean - this.facing.rotation.x) * Math.min(1, dt * 6);

    this._hinge(this.armL, HOLD_LIFT); // weapon held: both arms up, like the GLB rig's hold pose
    // recoil twitch on the gun arm: a brief kick that decays over ~140 ms
    this._kick = Math.max(0, this._kick - dt * 7);
    this._hinge(this.armR, HOLD_LIFT + this._kick * 0.4);

    // the voice: smooth the level like the GLB jaw did, and hinge the cranium lid open with it
    this.mouth += (this.mouthTarget - this.mouth) * Math.min(1, dt * 24);
    this._hinge(this.jaw, -this.mouth * MOUTH_OPEN);
    // feedback tints: only touch materials while something is actually decaying
    if (this._flashT > 0) {
      this._flashT = Math.max(0, this._flashT - dt * this._flashRate);
      this._applyTints();
    }
  }

  /** Recoil twitch on the gun arm (cosmetic; called where a shot happens, per tab). */
  recoil() {
    if (this.built) this._kick = 1;
  }
}

// Hats are the GLB rig's procedural prototypes (BassSpace Brawl's scene.ts), sized for a 0.4 m
// sphere head — the noodle wears the same locker.
const hatProtos = new Map();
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