// Level + rules constants shared by the scene (layout) and the game scripts (rules). One source of truth.
// Arena: a floating circular island with three jump-only satellite platforms, two ricochet pillars,
// open edges — knockback or a missed jump means a fall death (ring-out).

import { LEVELS, levelById } from './levels.js';

export const SPEED = 8;        // units per second ground speed; the authority integrates everyone
export const GRAV = -25;       // m/s², negative is down (engine-style sign)
export const BULLET_GRAV = 0; // STRAIGHT TRAJECTORY (author playtest 2026-12-19: "players hate the
                              // arching of the shots" — reverts REQ-013's mortar arcs). 0 = rounds
                              // fly dead straight: _shoot's solveLaunch returns null at grav<=0, so
                              // aimed shots fall through to the straight-pitch fallback (velocity AT
                              // the aim point) and _simBullets never bleeds vy. The ballistics solver
                              // stays (pure math; focusConvergedAim still rides OTS aim) for reuse.
export const JUMP_V = 9.5;     // jump launch velocity; apex ≈ 1.8u, airtime ≈ 0.76s — clears the 4u gaps
export const PLAYER_R = 0.4;   // player collision radius
export const PLAYER_H = 1.6;   // player capsule height (feet to head)
export const GUN_Y = 1.05;     // muzzle height above a player's feet
export const AIM_PLANE_Y = 1.0; // the plane the cursor raycasts onto for aiming
// REQ-015: pad aim distance — the right stick's analog magnitude maps onto this range (light push =
// PAD_AIM_MIN close, full push = PAD_AIM_MAX far) so a controller player can aim near AND far under
// the mortar arcs instead of being locked to one fixed range. Tuning knobs; playtest decides the feel.
export const PAD_AIM_MIN = 4;
export const PAD_AIM_MAX = 20;
export const KILL_Y = -9;      // below this: ring-out death

// REQ-023 death launch/fling — the cosmetic knock-back a killed body rides (the closest thing to a
// ragdoll this kinematic engine allows: true dynamic bodies/joints don't exist). Render-only: the
// vector is solved authority-side from the killing blow, broadcast on the additive `die` event
// (invariant 6 — degrades to no-launch if absent), and every tab offsets the dead body's mesh along
// it for the death window. It never touches the sim position, hitboxes or round flow. Tuning knobs;
// playtest decides the feel. `GRAV`/`FRICTION` are magnitudes (the cosmetic arc's own physics).
export const LAUNCH_SHOT_V = 7;     // u/s horizontal carry on a bullet kill
export const LAUNCH_SHOT_UP = 4.5;  // u/s upward bias on a bullet kill
export const LAUNCH_BOOM_V = 11;    // u/s horizontal carry on an explosive kill ("sends it skyward")
export const LAUNCH_BOOM_UP = 7;    // u/s upward bias on an explosive kill
export const LAUNCH_GRAV = 22;      // m/s² down-pull on the cosmetic arc (body pops, arcs, lands)
export const LAUNCH_FRICTION = 12;  // u/s² ground deceleration once it lands (a knocked body settles,
                                    //  it doesn't skate across the arena until the hide timer)

export const HP = 100;         // base health per round (bigger pool = cards scale in visible ways)

// Base weapon stats; cards modify these multiplicatively/additively (see cards.js).
// 100hp pool + 50 dmg = two base hits per kill: snappy, and every card modifier lands on a
// number you can feel (a +25% damage card is +12.5 — visible in the damage numbers).
export const WEAPON = {
  dmg: 50, speed: 26, interval: 0.42, radius: 0.22, count: 1,
  spread: 0, bounces: 0, bounceKeep: 0.5, knock: 7, life: 2.4,
  mag: 3, reloadT: 1.2, // magazine size + auto-reload seconds (Rounds2d.md §3: ammunition is a
                        // lifecycle stage — an empty magazine refills itself; cards scale these later).
                        // 2026-12-19 author tuning (REQ-026): default mag 12 -> 3 — a short mag makes
                        // the reload beat (Battery/Mending) and Deadeye's drain bonus bite every volley.
};

// Match and round structure: elimination rounds, first to WINS_NEEDED wins the match.
export const SOLO_WAIT = 15;     // lobby grace: a lone host starts without players after this
export const LOBBY_GRACE = 5;    // REQ-043: trickle window after the last ready-up pick — late joiners re-arm it with an offer of their own
export const LOBBY_FALLBACK = 90; // REQ-043: anti-stall — stragglers still reading the overlay get auto-picked and the match rolls on
export const ROUND_TIME = 90;    // authority-owned round timer; sudden death chip damage after it
export const WINS_NEEDED = 3;    // default first-to for a match (host settings override it 1–10)
export const OFFERS_DEFAULT = 3; // cards a loser drafts from by default (host settings override 1–6)
export const INTRO_TIME = 3;     // countdown before each round
export const END_TIME = 3.5;     // round-end banner before the draft
export const DRAFT_TIME = 20;    // losers pick cards; auto-pick first offered when it expires
export const MATCH_RESET = 6;    // match-end banner, then a fresh match (builds reset)
export const SUDDEN_DPS = 6;     // chip damage per second to every fighter once the timer runs out

// Poison delivery (vanilla ROUNDS shape, REQ-028): a poison round's damage IS the DoT — the
// impact number disappears and the pool drips out over POISON_TIME. The old fixed POISON_DPS
// tick is gone: the drain rate now derives from the pool itself (see poisonTick).
export const POISON_TIME = 4;

/**
 * One tick of poison drain (REQ-028, pure + unit-gated). `pool` is the undelivered DoT damage,
 * `deadline` when the drip window closes. The rate is pool/time-remaining, so the pool drains
 * LINEARLY and lands on zero exactly at the deadline: every point is delivered before expiry (no
 * waste, no zombie pool), and a fresh poison hit mid-window re-phases the drain (the sim adds to
 * the pool and pushes the deadline out). A dt that overshoots the deadline is clamped to the
 * pool; an expired deadline dumps whatever is left — defensive, the sim keeps pool and deadline
 * in lockstep, so that branch only fires on state corruption.
 */
export function poisonTick(pool, deadline, now, dt) {
  if (!(pool > 0)) return { hp: 0, pool: 0 };
  const u = deadline - now;
  if (u <= 1e-6) return { hp: pool, pool: 0 };
  const hp = Math.min(pool, (pool / u) * dt);
  return { hp, pool: pool - hp };
}

// Explosive splash. (The old post-bounce homing constants — HOMING_TIME/HOMING_TURN — are gone
// with REQ-013's rework: homing rounds no longer steer continuously, they re-solve a trajectory at
// the nearest foe on each bounce, so there is no guidance window or turn rate to tune.)
export const EXPLODE_R = 3.0;

// Block bubble (Rounds2d.md §1's defensive ability). A press spends a banked charge: an
// omnidirectional bubble lives a split second around the blocker, and every round inside it is
// PARRED BACK AT ITS SHOOTER automatically — there is no separate parry mechanic anywhere.
// Cooldown and reload are ONE thing: the bank refills at a reload cadence, so "cooldown" is just
// time-to-next-reload. Cards modify t (bubble window), rl (reload seconds) and bank (capacity) via
// stats.p — block cards read exactly like weapon cards.
// Design intent (author-confirmed): the window is BRUTAL on purpose — a mistimed block leaves you
// naked as punishment. A press on an empty bank does nothing, full stop: no buffering, no queue.
// The visible shell (added after playtest) exists so you can SEE the window, not to soften it.
export const BLOCK = {
  r: 1.6,        // bubble radius around the blocker's chest, world units
  t: 0.35,       // active window — cards extend it; visible as a shield shell for the whole window
  rl: 5,         // reload seconds: one fresh charge lands in the bank every this many seconds
  bank: 1,       // charges stored; starts full and refills at cadence rl (cards raise the cap)
};

// Network budgets. The 20 Hz/80 ms pair was the template's proven budget, but this is an action
// game and the author felt it (2026-12-17, REQ-009): the author's rooms run 2-4 players on
// broadband, so snapshots go to 60 Hz (16 ms arrival step) with a 2-interval (33 ms) render
// buffer — ~16 ms of jitter absorption is comfortable on well-routed broadband, and every remote
// body (and your own when you're the client) renders 47 ms behind the authority instead of 80.
// Upload math that keeps this honest: host upload = clients × rate × ~2.5 KB — 2-4 players at
// 60 Hz is ~2.5-5 Mbps up (fine); a full 8-player room would be ~10-12 Mbps up, so re-check
// before running 60 Hz in big rooms (the relationship test below guards the pair either way).
export const SNAP_HZ = 60;
// Inputs are ~80-byte messages; 60 Hz costs the host ~40 KB/s TOTAL across an 8-client room —
// nothing next to the snapshots — and halves the input quantization (33 -> 16 ms), which is the
// first third of the click-to-action chain on a client tab. (REQ-009 part 2.)
export const INPUT_HZ = 60;
export const MAX_BULLETS = 48;   // authority caps live bullets; snapshots mirror this count
export const INTERP_DELAY = 0.033; // 2 snapshot intervals at 60 Hz: smooth, bounded lag (was 0.08 @ 20 Hz)

// Isometric camera: angled overhead like Coin Rally, orbitable locally with Q/E.
export const CAM_DIST = 34;
export const CAM_HEIGHT = 24;
export const CAM_SPEED = 2.4;    // rad/s while Q or E is held

// Arena footprint. Everything is walkable ground at y=0 inside these circles. The live arena is a
// BINDING (let, not const): the scene builds every level from levels.js as a hidden variant group,
// and the authority swaps one by broadcasting its id (snapshot scalar `lv`, additive) — each tab runs
// setActiveLevel off the same data, so layout never syncs per-node (shared truth, invariant 5).

let active = LEVELS[0];
export let ISLAND = active.island; // main walkable circle
export let SATS = active.sats;     // jump-only satellites
export let PILLARS = active.pillars; // solid boxes: bullets bounce, players push out (below h); TOPS ARE LANDABLE (BUG-006) — one-way catch like decks, sides solid below the top
export let DECKS = active.decks ?? [];   // platforms: ONE-WAY tops — jump up through, land on top when falling from above (stairs are stacked decks). Sides are SOLID walls for grounded/falling players (BUG-007); rising players pass through the side zone, which is what keeps stair hops alive. Bullets see decks as SOLID BOXES too (BUG-024, author: "anything that looks like a solid surface, including deck sides should stop bullets") — the one-way grammar is a PLAYER contract only.
export let PADS = active.pads ?? [];     // launch circles on the ground: a grounded player touching one fires straight up
export let SPAWNS = active.spawns;   // ring slots; ids map modulo the list length

/** Swap the live arena bindings to level `id` (unknown ids fall back to the first level). */
export function setActiveLevel(id) {
  active = levelById(id);
  ISLAND = active.island;
  SATS = active.sats;
  PILLARS = active.pillars;
  DECKS = active.decks ?? [];
  PADS = active.pads ?? [];
  SPAWNS = active.spawns;
  return active;
}

// ---- verticality resolution (pure: the authority simulates, unit tests pin every case) ----

export const PAD_V = 15;      // launch velocity when a pad fires; apex ≈ 4.5u — clears any deck top with room to steer
export const PAD_CD = 0.6;    // seconds before the same player can trigger a pad again (no standing-bounce loops)

/** Is the player circle over this box's footprint (deck or pillar)? */
export function overBox(x, z, b, rad = PLAYER_R) {
  return Math.abs(x - b.x) <= b.hw + rad && Math.abs(z - b.z) <= b.hd + rad;
}

/** Is the player circle over this deck's footprint? */
export function overDeck(x, z, d, rad = PLAYER_R) {
  return overBox(x, z, d, rad);
}

/**
 * Highest surface to land on this tick, or null (airborne / over the void). One-way semantics:
 * a deck or pillar top only catches a player whose FEET STARTED at or above its top (prevY >= h —
 * jumping up through it passes freely) and whose new y has reached that top. The island plane
 * keeps the classic `y <= 0` rule. Stairs are just decks with graded heights: walking across the
 * seam re-snaps every tick because prevY === h still satisfies the crossing test. Pillar tops
 * joined the catch in BUG-006 (the author overrode "never walkable on top" — jump on them).
 */
export function snapGround(x, z, prevY, y) {
  let g = null;
  if (onIsland(x, z) && y <= 1e-9) g = 0;
  for (const d of DECKS) {
    if (prevY >= d.h - 1e-3 && y <= d.h + 1e-9 && d.h > (g ?? -Infinity) && overBox(x, z, d)) g = d.h;
  }
  for (const p of PILLARS) {
    if (prevY >= p.h - 1e-3 && y <= p.h + 1e-9 && p.h > (g ?? -Infinity) && overBox(x, z, p)) g = p.h;
  }
  return g;
}

/** The pad whose circle contains this point on its surface plane (optional `y`, default ground), or null. */
export function padAt(x, z, y = 0) {
  for (const p of PADS) {
    if (Math.abs(y - (p.y ?? 0)) < 0.5 && Math.hypot(x - p.x, z - p.z) <= p.r) return p;
  }
  return null;
}

// Slot colors — the scene paints rigs and spawn pads with these; scripts tint VFX (death bursts)
// from the same table so a client can render its own effects without any synced color state.
export const SLOT_COLORS = ['#4a7bd0', '#d9534f', '#5cb85c', '#f0ad4e', '#9b59b6', '#1abc9c', '#e84393', '#fd7f6f'];
export const slotColor = (id) => SLOT_COLORS[((id % SLOT_COLORS.length) + SLOT_COLORS.length) % SLOT_COLORS.length];

/** Is (x, z) over walkable ground (main island or any satellite)? */
export function onIsland(x, z) {
  const dx = x - ISLAND.x;
  const dz = z - ISLAND.z;
  if (dx * dx + dz * dz <= ISLAND.r * ISLAND.r) return true;
  for (const s of SATS) {
    const sx = x - s.x;
    const sz = z - s.z;
    if (sx * sx + sz * sz <= s.r * s.r) return true;
  }
  return false;
}

const SOLID_TOP_EPS = 1e-6;

/**
 * Push a player circle out of any solid box it overlaps below its top — minimum-penetration axis
 * wins. PILLARS are solid walls: their sides push out for EVERY player, rising included. DECKS are
 * one-way platforms: a RISING player (vy > 0) passes through their side zone untouched — the
 * contract that keeps stair hops and jump-up-throughs alive (rise through the side, catch the top
 * on the way down) — while grounded/falling players are wall-blocked (BUG-007). A player standing
 * ON a top (feet == h, vy == 0) is never pushed; they walk across it freely. Tops of BOTH catch
 * falls from above via snapGround (BUG-006).
 *
 * BUG-009 (author playtest 2026-12-17): "jumping lets me clip into walls and columns, when I land
 * I get teleported out." BUG-007 originally let a RISING player pass through EVERY side, but that
 * only makes sense for a box you can actually reach the top of. A 4.5u pillar top is far out of
 * jump reach (apex ≈ 1.8u), so passing through its side just dropped you inside the box, and the
 * landing push-out then teleported you back out. Pillar sides are solid for everyone now; the
 * author's override of the documented one-way-tops grammar, recorded here and in BUG-009.
 */
export function resolveSolids(x, z, rad, y, vy = 0) {
  // pillars: solid for everyone, rising included (BUG-009)
  for (const b of PILLARS) {
    if (y >= b.h - SOLID_TOP_EPS) continue; // feet at/above the top: standing on it, not inside it
    const dx = x - b.x;
    const dz = z - b.z;
    const px = b.hw + rad - Math.abs(dx);
    const pz = b.hd + rad - Math.abs(dz);
    if (px <= 0 || pz <= 0) continue;
    if (px < pz) x += dx < 0 ? -px : px;
    else z += dz < 0 ? -pz : pz;
  }
  // decks: one-way — a rising player passes through the side zone (stair hops / jump-throughs),
  // grounded and falling players are blocked (BUG-007)
  if (vy <= 0) {
    for (const b of DECKS) {
      if (y >= b.h - SOLID_TOP_EPS) continue;
      const dx = x - b.x;
      const dz = z - b.z;
      const px = b.hw + rad - Math.abs(dx);
      const pz = b.hd + rad - Math.abs(dz);
      if (px <= 0 || pz <= 0) continue;
      if (px < pz) x += dx < 0 ? -px : px;
      else z += dz < 0 ? -pz : pz;
    }
  }
  return [x, z];
}

/**
 * Bullet-vs-pillar probe: when the bullet sphere overlaps a pillar box, return the reflection
 * normal of the minimum-penetration face ([nx, nz]) or null. The flight must actually overlap
 * the box vertically (sphere bottom `y - r` below the top) — a shot lobbed clear over a short
 * pillar passes instead of ricocheting off nothing (BUG-006 prep: the level pass adds
 * jump-on-able low pillars, and they must be honest cover, not 2D walls). Omitting `y` keeps
 * the old ground-level semantics. Decks never block bullets — cover stays pillars' job.
 */
export function pillarNormal(x, z, r, y = 0) {
  for (const p of PILLARS) {
    if (y - r >= p.h) continue; // flight clears the top
    const dx = x - p.x;
    const dz = z - p.z;
    const px = p.hw + r - Math.abs(dx);
    const pz = p.hd + r - Math.abs(dz);
    if (px <= 0 || pz <= 0) continue;
    return px < pz ? [dx < 0 ? -1 : 1, 0] : [0, dz < 0 ? -1 : 1];
  }
  return null;
}

/**
 * BUG-024 (author playtest 2026-12-20: "ricoche seems inconsistant. Sometimes doesn't bounce
 * on hit" — scope call mid-fix: "Anything that looks like a solid surface, including deck sides
 * should stop bullets"): the bullet-vs-solid solver. EVERY box that reads solid to the eye —
 * pillar bodies AND deck bodies — reflects rounds, with penetration measured on all THREE axes
 * and the minimum-penetration face winning: a round dropping onto a deck TOP bounces UP, a round
 * flying into a deck SIDE bounces back (the old horizontal-only pillarNormal pushed a top-struck
 * round out through the side, and decks never blocked bullets at all).
 *
 * Two bugs this closes at once:
 *  1. the old bounce flipped velocity WITHOUT moving the round, so the next substep (fast rounds
 *     cover up to 0.35u each) re-fired the overlap inside the same box and spent ANOTHER bounce —
 *     a Ricochet round could burn every bounce mid-pillar and die there ("sometimes doesn't
 *     bounce"). The exit point below stands the round 0.02u clear of the face it left: one
 *     contact, exactly one bounce.
 *  2. decks were bullet-transparent ("cover stays pillars' job") — superseded by the author's
 *     all-surfaces call; the one-way grammar below stays a PLAYER contract, bullets see a box.
 *
 * The vertical gate comes for free: a round whose sphere clears a box top (oy <= 0) never
 * collides — shots lobbed over short cover still pass (BUG-006 prep). Unit-gated against
 * `pillarNormal` on shared cases + the one-bounce-per-contact property (tests/rounds.test.mjs).
 *
 * @param {number} x,y,z  sphere centre (the round)
 * @param {number} r      sphere radius
 * @returns {{axis:number, sign:number, kind:string, x:number, y:number, z:number}|null}
 *   axis 0=x / 1=y / 2=z (the face to reflect), sign = push direction on that axis,
 *   kind 'pillar'|'deck' (which box — diag semantics), x/y/z = the exit point just
 *   outside the face; null when nothing overlaps.
 */
export function solidExit(x, y, z, r) {
  const EPS = 0.02;
  const test = (bx, by, bz, hw, hh, hd, kind) => {
    const dx = x - bx; const dy = y - by; const dz = z - bz;
    const ox = hw + r - Math.abs(dx);
    if (ox <= 0) return null;
    const oy = hh + r - Math.abs(dy);
    if (oy <= 0) return null;
    const oz = hd + r - Math.abs(dz);
    if (oz <= 0) return null;
    if (ox <= oy && ox <= oz) {
      const s = dx < 0 ? -1 : 1; // tie-break order x → y → z: deterministic, matches pillarNormal's x-first
      return { axis: 0, sign: s, kind, x: bx + s * (hw + r + EPS), y, z };
    }
    if (oy <= oz) {
      const s = dy < 0 ? -1 : 1;
      return { axis: 1, sign: s, kind, x, y: by + s * (hh + r + EPS), z };
    }
    const s = dz < 0 ? -1 : 1;
    return { axis: 2, sign: s, kind, x, y, z: bz + s * (hd + r + EPS) };
  };
  for (const p of PILLARS) {
    const hit = test(p.x, p.h / 2, p.z, p.hw, p.h / 2, p.hd, 'pillar');
    if (hit) return hit;
  }
  for (const d of DECKS) {
    const hit = test(d.x, d.h / 2, d.z, d.hw, d.h / 2, d.hd, 'deck');
    if (hit) return hit;
  }
  return null;
}

/**
 * BUG-026 (author: "Explosive rounds is eating ricoche. Bullet should still bound and explode on
 * each bounce"): what a solid-surface contact does to a bullet, as a pure decision — the sim applies
 * the motion, this names the contract. An explosive round detonates on EVERY contact; while it has
 * bounces left it ALSO bounces and keeps flying (a bouncing bomb), and the final blast (no bounces
 * left) kills it. A normal round bounces if it can, else it pops. The three decisions:
 *   boom   — detonate here (splash at the contact point)
 *   bounce — reflect + decrement, keep flying
 *   dies   — this is the last contact; the round ends here
 * The bug this fixes: explosive rounds used to detonate-and-die on first contact, so Ricochet /
 * Targetbounce did nothing for an explosive build ("explosive is eating ricoche").
 */
export function surfaceContact(explodes, bouncesLeft) {
  const bounce = bouncesLeft > 0;
  return { boom: !!explodes, bounce, dies: !bounce };
}

/**
 * REQ-046 (author: "turn friendly fire on"): a round cannot hit its OWN shooter for FF_ARM_T
 * seconds after it leaves the barrel — the single friendly-fire exception. It exists so a build
 * whose movement speed outpaces the muzzle speed doesn't instantly run into its own round and kill
 * itself. After that window, bounced rounds and explosions are a hazard to everybody, the shooter
 * included.
 */
export const FF_ARM_T = 0.2;

/**
 * REQ-046: may bullet `b` damage player `targetId` right now? The friendly-fire contract, pure and
 * unit-gated: the shooter is protected ONLY while the round is still arming; everybody else — and
 * the shooter once armed — is fair game. Callers still apply their own alive/spectator/skip checks.
 */
export function friendlyFireHit(b, targetId, simT) {
  return !(targetId === b.o && simT < (b.armUntil ?? 0));
}

/** Shortest signed angle from a to b, wrapped into [-π, π] — homing steering needs it every substep. */
export function angleDelta(a, b) {
  return ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
}

/**
 * REQ-015: the aim distance a right-stick deflection maps to. `mag` is the stick's analog push
 * (0..1, past deadzone): a light push aims at PAD_AIM_MIN, a full push at PAD_AIM_MAX, linear
 * between. Pure + clamped so the two synthesis sites (authority id-0 + client) share one truth and
 * it is unit-gated without a gamepad. Out-of-range mags clamp to the endpoints.
 */
export function padAimDistance(mag) {
  const m = Math.max(0, Math.min(1, Number.isFinite(mag) ? mag : 0));
  return PAD_AIM_MIN + (PAD_AIM_MAX - PAD_AIM_MIN) * m;
}

/**
 * REQ-014: screen-space move (sx right, sy up-screen) rotated into world [x, z] by a camera
 * azimuth. `az` is an azimuth whose NEGATIVE [sin, cos] points where the camera LOOKS. The iso rig
 * looks along -[sin(camAz), cos(camAz)], so it passes camAz verbatim. The over-the-shoulder rig
 * looks along +[sin(otsYaw), cos(otsYaw)] — the OPPOSITE sign — so it passes otsYaw + PI. Pass the
 * wrong azimuth and the controls run backwards ("back is forward"). Pure — unit-gated.
 */
export function moveBasis(sx, sy, az) {
  const c = Math.cos(az);
  const s = Math.sin(az);
  return [sx * c - sy * s, -sx * s - sy * c];
}