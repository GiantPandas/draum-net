import { Node3D } from 'draum';
import { NoodleAvatar } from './noodle_avatar.js';
import { RiggedAvatar } from './rigged_avatar.js';
import { sanitizeChar } from './characters.js';
import { InterpBuffer } from '../vendor/features/interp/index.js';
import { INTERP_DELAY, LAUNCH_GRAV, LAUNCH_FRICTION } from './level.js';

const DEATH_HIDE_T = 1.7; // the death clip lands and reads before the body leaves the stage

/**
 * One pre-placed player slot. Hidden until a member claims it. The authority writes the true
 * position every tick; clients render BETWEEN the last two received snapshots (interp plugin —
 * never chase a 20 Hz target with an exponential lerp, it pulses velocity on every arrival).
 * The one exception is REQ-010: the LOCAL slot on a client tab renders that client's own predicted
 * pose (`predicted`, integrated from the client's inputs with the authority's movement step and
 * reconciled against every snapshot) — remote slots never predict and never simulate. A slot is
 * never spawned or despawned at runtime — rooms are bounded by the scene (AGENTS.md invariant 5).
 *
 * The body is the character the member picked (characters.js roster): the noodle by default, or
 * one of the rigged five driven by SpaceChad's clip library (rigged_avatar.js). Swaps are cosmetic
 * rebuilds — `setCharacter` disposes the old avatar and builds the new one; gameplay geometry
 * stays as it was: origin = feet, hitbox PLAYER_H tall. The noodle keeps the scene's floating gun
 * child at GUN_Y; rigged characters carry their own gun on the `ik_hand_gun` bone, so the scene
 * gun hides while they wear it.
 */
export class PlayerActor extends Node3D {
  index = 0;
  color = '#4a7bd0'; // per-slot tint passed by the scene; skins can re-tint later
  claimedBy = null; // member id, or null while free
  authoritative = false; // authority tab: true for claimed slots
  ibuf = new InterpBuffer({ delay: INTERP_DELAY }); // client: last received snapshots — interpolated over
  target = null;       // client warm-up fallback chase while the buffer has < 2 entries
  yawTarget = null;    // client: facing angle the mesh smooths toward during warm-up
  predicted = null;    // REQ-010: [x,y,z] the local player's predicted pose (client tab only) —
                       // rendered instead of the interp buffer; the game reconciles it against the
                       // authority every snapshot (snap/blend/defer). Remote slots never set this.
  mouthTarget = 0;     // 0..1 voice level the mouth follows (voice plugin drives this)
  groundY = 0;         // surface underfoot (sim floorY, -999 airborne): the avatar's air check is relative

  avatar = null;
  charId = 'noodle';   // the character the current avatar is (roster id)
  _buildFailed = false;
  _charBusy = null;    // character id mid-swap (async builds: one at a time per slot)
  _charPending = null; // a newer pick that arrived mid-swap
  _hideAt = 0;         // wall-clock seconds: hide the body when the death clip has read
  _launch = null;      // REQ-023: {vx,vy,vz} cosmetic death-fling velocity (null = no fling)
  _launchOff = null;   // REQ-023: {x,y,z} integrated offset the fling adds on top of the base
  _launchBase = null;  // REQ-023: {x,y,z} the death spot the fling is measured from (see stepLaunch)

  ready() {
    this.visible = false;
    // the scene's floating gun is the first child (named 'Gun'); rigged characters carry their own
    this.gunNode = this.getObjectByName('Gun') ?? this.children.find((c) => c !== this.avatar?.root) ?? null;
    this.avatar = new NoodleAvatar(this.color);
    this.add(this.avatar.root);
    // Each slot builds its own noodle from the cached skap module (own skeleton, own tints);
    // slots stay hidden until it's in.
    this.avatar.build().then(() => {
      this.avatar?._prev?.copy(this.position); // seed the speed estimate (same spike as a mid-game swap)
    }).catch((err) => {
      this._buildFailed = true;
      this._buildError = String(err?.message ?? err); // diag surfaces it; never fail silently
    });
  }

  /** Record one received snapshot row — arrival time is the sample clock (interp plugin). */
  feedPose(x, y, z, yaw) {
    this.ibuf.feed(performance.now() / 1000, { x, y, z, yaw });
  }

  /** Teleport, first reveal or departure: every interpolated pair is dead. */
  clearPose() {
    this.ibuf.clear();
    this.target = null;
    this.yawTarget = null;
  }

  /**
   * Swap the slot's body to a roster character (cosmetic; the member's `ch` field drives it).
   * The old avatar is disposed once the new one is built, so a failed swap never leaves the slot
   * bodiless. A pick arriving mid-swap supersedes the one in flight.
   */
  async setCharacter(id) {
    const want = sanitizeChar(id);
    if (this._charBusy) { this._charPending = want; return; } // one build at a time; the loop re-checks
    if (want === this.charId && this.avatar?.built) return;
    this._charBusy = want;
    try {
      while (true) {
        const target = this._charBusy;
        this._charPending = null;
        if (target === this.charId && this.avatar?.built) break;
        const old = this.avatar;
        const av = target === 'noodle' ? new NoodleAvatar(this.color) : new RiggedAvatar(target, this.color);
        this.avatar = av;
        this.add(av.root);
        try {
          await av.build();
        } catch (err) {
          this._buildFailed = true;
          this._buildError = String(err?.message ?? err);
          av.root.removeFromParent();
          this.avatar = old; // the old body stays until a swap succeeds
          break;
        }
        if (old) { old.root.removeFromParent(); old.dispose?.(); }
        this.charId = target;
        // the new body's speed estimate starts at the origin — seed it with our position or the
        // first frame reads as a teleport-sized sprint and strobes the jog cycle
        av._prev?.copy(this.position);
        if (this.gunNode) this.gunNode.visible = target === 'noodle'; // rigged chars carry the ik_hand_gun gun
        // carry the slot's cosmetic state onto the new body (the tick loop re-applies on key change)
        av.setPoisoned?.(this._poisoned ?? false);
      }
    } finally {
      this._charBusy = null;
    }
  }

  process(dt) {
    // the death clip plays on the spot, then the body leaves (the round/respawn flow re-shows it)
    if (this._hideAt && performance.now() / 1000 >= this._hideAt) {
      this._hideAt = 0;
      this.visible = false;
    }
    const av = this.avatar;
    if (!this.authoritative) {
      // Render received snapshots INTERP_DELAY behind the newest pair: constant apparent motion
      // between 20 Hz arrivals instead of a chase that pulses on each one. Only known states are
      // drawn (invariant 2); stalls hold the nearest entry, never extrapolate. EXCEPT the local
      // slot while REQ-010 prediction is live: that body renders the client's own guess (integrated
      // every frame from the client's inputs — zero round trip), corrected by the game's
      // reconciliation; facing still rides the snapshot path.
      const pose = this.ibuf.sample(performance.now() / 1000);
      if (this.predicted) {
        this.position.set(this.predicted[0], this.predicted[1], this.predicted[2]);
        if (pose) this.rotation.y = pose.yaw ?? this.rotation.y;
      } else if (pose) {
        this.position.set(pose.x, pose.y, pose.z);
        this.rotation.y = pose.yaw ?? this.rotation.y; // the plugin lerps yaw on the shortest arc
      } else if (this.target) {
        const k = Math.min(1, dt * 12); // warm-up fallback until the second snapshot lands
        this.position.x += (this.target[0] - this.position.x) * k;
        this.position.y += (this.target[1] - this.position.y) * k;
        this.position.z += (this.target[2] - this.position.z) * k;
        if (this.yawTarget !== null) {
          // shortest-arc yaw smoothing so facing never spins the long way around
          let d = this.yawTarget - this.rotation.y;
          d = (((d + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
          this.rotation.y += d * k;
        }
      }
    }
    // REQ-023: the cosmetic death-fling rides ON TOP of whatever position this tab just wrote (the
    // client writer above, or — authority tab — the frozen death spot the tick loop leaves for dead
    // members). Living bodies carry no launch, so this is a no-op for everyone but the freshly dead.
    this.stepLaunch(dt);
    if (!av || !av.built) return; // invisible until the template lands
    // facing rides along so the avatar can pick the directional gait (fwd/back/strafe vs the aim)
    av.update(dt, this.position, this.mouthTarget, this.groundY, this.rotation.y);
  }

  /** Cosmetic recoil twitch on the gun arm (shots call it per tab). */
  recoil() {
    if (this.avatar?.built) this.avatar.recoil();
  }

  /** Cosmetic feedback: white hit-flash pulse; delegates once the rig exists. */
  flash() {
    if (this.avatar?.built) this.avatar.hitFlash();
  }

  /** Round-win wash (POLISH-PLAN §E): the winner's body glows gold, slower than a hit flash so
   *  it reads across the arena. Two probe-verified tunings (2026-12-17): the 1.0 diffuse lerp is
   *  what makes it read as a colour change at all (emissive alone rolls off to warm white under
   *  the scene light), and the wash colour is a saturated amber — the pale #ffd75e tone-mapped
   *  back to cream and was invisible against the pale bodies. */
  wash(color = '#ffb300', rate = 1.6) {
    if (this.avatar?.built) this.avatar.hitFlash(color, rate, 1.0);
  }

  /** Poison rim on/off (from the snapshot's additive `po` bit — cosmetic only). */
  setPoisoned(on) {
    this._poisoned = !!on;
    if (this.avatar?.built) this.avatar.setPoisoned(on);
  }

  /** Death: the rigged five fall (clip holds, body hides after it reads); the noodle just leaves.
   *  `launch` (REQ-023) is the optional [vx,vy,vz] knock-back the authority solved for the killing
   *  blow — the body rides it as a cosmetic offset for the death window (render-only; the sim
   *  position stays the authority's truth). A missing/zero vector degrades to the old in-place fall. */
  playDeath(launch = null) {
    const av = this.avatar;
    if (av?.built && av.playDeath) {
      av.playDeath();
      this._hideAt = performance.now() / 1000 + DEATH_HIDE_T;
      if (Array.isArray(launch) && launch.length === 3 && launch.every((n) => Number.isFinite(n))
        && (launch[0] !== 0 || launch[1] !== 0 || launch[2] !== 0)) {
        this._launch = { vx: launch[0], vy: launch[1], vz: launch[2] };
        this._launchOff = { x: 0, y: 0, z: 0 };
        // the death spot is the fling's origin — measured from here every frame, NOT accumulated
        // onto a position nothing resets (the authority tick skips dead members, so on the host tab
        // this.position would otherwise never be rewritten and += would drift at the integral).
        this._launchBase = { x: this.position.x, y: this.position.y, z: this.position.z };
      }
    } else {
      this.visible = false;
    }
  }

  /**
   * REQ-023: advance the cosmetic death-fling by dt and place the body at base + offset. Called
   * once per frame from process(). The offset is integrated from the launch velocity (gravity pulls
   * it down, ground friction settles the slide) and the position is SET to base+off every frame —
   * base is the death spot captured at arm time — so the arc is stable on BOTH tabs: the client
   * writer resets position each frame anyway, and the authority tick SKIPS dead members (never
   * rewrites their position), so an additive += there would drift at the integral of the offset.
   * Living bodies carry no launch (no-op). Render-only: the sim position is untouched by the game.
   */
  stepLaunch(dt) {
    const L = this._launch;
    if (!L) return;
    const off = this._launchOff;
    const base = this._launchBase;
    L.vy -= LAUNCH_GRAV * dt;
    off.x += L.vx * dt;
    off.y += L.vy * dt;
    off.z += L.vz * dt;
    if (off.y <= 0) { // landed: no sink below the death spot; friction decelerates the slide
      off.y = 0;
      L.vy = 0;
      const sp = Math.hypot(L.vx, L.vz);
      if (sp > 0) {
        const dec = Math.min(sp, LAUNCH_FRICTION * dt);
        L.vx -= (L.vx / sp) * dec;
        L.vz -= (L.vz / sp) * dec;
      }
    }
    this.position.set(base.x + off.x, base.y + off.y, base.z + off.z);
  }

  /** Respawn / round start: clear every held anim state (death, dance, block) and reset the pose. */
  resetAnim() {
    this._hideAt = 0;
    this._launch = null; // REQ-023: a fresh body never rides last round's fling
    this._launchOff = null;
    this._launchBase = null;
    if (this.avatar?.built) this.avatar.resetState?.();
  }

  /** Jump straight to a position and facing (first reveal / round respawn): no fly-in. */
  snapTo(x, y, z, yaw = null) {
    this.position.set(x, y, z);
    this._launch = null; // REQ-023: a teleport invalidates the fling offset with everything else
    this._launchOff = null;
    this._launchBase = null;
    if (yaw !== null) this.rotation.y = yaw;
    this.clearPose(); // a teleport invalidates every interpolated pair
    this.predicted = null; // REQ-010: the predicted pose dies with the teleport (the game re-seeds
    // prediction from the authoritative row; until the next predict tick the snapped position stands)
    // teleport: drop the avatar's speed estimate so the walk cycle doesn't spew a sprint frame
    if (this.avatar?.built) {
      this.avatar._prev.set(x, y, z);
      this.avatar._speed = 0;
      this.avatar._air = false;
      this.avatar._airT = 0;
      this.avatar._airEntryT = 0;
      this.avatar._wasAir = false;
      this.avatar._walking = false;
      this.avatar._rate = 1;
      this.avatar.facing.rotation.x = 0; // lean eases back in from level
    }
  }
}