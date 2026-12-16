// Level + rules constants shared by the scene (layout) and the game scripts (rules). One source of truth.
// Arena: a floating circular island with three jump-only satellite platforms, two ricochet pillars,
// open edges — knockback or a missed jump means a fall death (ring-out).

import { LEVELS, levelById } from './levels.js';

export const SPEED = 8;        // units per second ground speed; the authority integrates everyone
export const GRAV = -25;       // m/s², negative is down (engine-style sign)
export const JUMP_V = 9.5;     // jump launch velocity; apex ≈ 1.8u, airtime ≈ 0.76s — clears the 4u gaps
export const PLAYER_R = 0.4;   // player collision radius
export const PLAYER_H = 1.6;   // player capsule height (feet to head)
export const GUN_Y = 1.05;     // muzzle height above a player's feet
export const AIM_PLANE_Y = 1.0; // the plane the cursor raycasts onto for aiming
export const KILL_Y = -9;      // below this: ring-out death

export const HP = 100;         // base health per round (bigger pool = cards scale in visible ways)

// Base weapon stats; cards modify these multiplicatively/additively (see cards.js).
// 100hp pool + 50 dmg = two base hits per kill: snappy, and every card modifier lands on a
// number you can feel (a +25% damage card is +12.5 — visible in the damage numbers).
export const WEAPON = {
  dmg: 50, speed: 26, interval: 0.42, radius: 0.22, count: 1,
  spread: 0, bounces: 0, bounceKeep: 0.5, knock: 7, life: 2.4,
  mag: 12, reloadT: 1.2, // magazine size + auto-reload seconds (Rounds2d.md §3: ammunition is a
                         // lifecycle stage — an empty magazine refills itself; cards scale these later)
};

// Match and round structure: elimination rounds, first to WINS_NEEDED wins the match.
export const SOLO_WAIT = 15;     // lobby grace: a lone host starts without players after this
export const ROUND_TIME = 90;    // authority-owned round timer; sudden death chip damage after it
export const WINS_NEEDED = 3;    // default first-to for a match (host settings override it 1–10)
export const OFFERS_DEFAULT = 3; // cards a loser drafts from by default (host settings override 1–6)
export const INTRO_TIME = 3;     // countdown before each round
export const END_TIME = 3.5;     // round-end banner before the draft
export const DRAFT_TIME = 20;    // losers pick cards; auto-pick first offered when it expires
export const MATCH_RESET = 6;    // match-end banner, then a fresh match (builds reset)
export const SUDDEN_DPS = 6;     // chip damage per second to every fighter once the timer runs out

// Damage-over-time carried by Poison cards.
export const POISON_DPS = 2;     // 2/s for POISON_TIME s = 8 damage
export const POISON_TIME = 4;

// Explosive splash and post-bounce homing.
export const EXPLODE_R = 3.0;
export const HOMING_TIME = 2.0;  // seconds of guidance after a bounce
export const HOMING_TURN = 9.0;  // rad/s at base bullet speed, scaled by speed — turning radius ≈ 3u for every bullet card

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

// Network budgets (the template's proven rates). Clients render these interpolated, not chased:
// the interp plugin (vendor/features/interp) with INTERP_DELAY — 20 Hz arrivals must not read as
// 20 Hz motion.
export const SNAP_HZ = 20;
export const INPUT_HZ = 30;
export const MAX_BULLETS = 48;   // authority caps live bullets; snapshots mirror this count
export const INTERP_DELAY = 0.08; // client renders ~1.6 snapshot intervals behind the newest: smooth, bounded lag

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
export let PILLARS = active.pillars; // solid boxes: bullets bounce, players push out (below h)
export let DECKS = active.decks ?? [];   // ONE-WAY platforms: jump up through them, land on top when falling from above (stairs are stacked decks). No side collision, no bullet blocking — cover stays pillars' job.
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

/** Is the player circle over this deck's footprint? */
export function overDeck(x, z, d, rad = PLAYER_R) {
  return Math.abs(x - d.x) <= d.hw + rad && Math.abs(z - d.z) <= d.hd + rad;
}

/**
 * Highest surface to land on this tick, or null (airborne / over the void). One-way semantics:
 * a deck only catches a player whose FEET STARTED at or above its top (prevY >= h — jumping up
 * through it passes freely) and whose new y has reached that top. The island plane keeps the
 * classic `y <= 0` rule. Stairs are just decks with graded heights: walking across the seam
 * re-snaps every tick because prevY === h still satisfies the crossing test.
 */
export function snapGround(x, z, prevY, y) {
  let g = null;
  if (onIsland(x, z) && y <= 1e-9) g = 0;
  for (const d of DECKS) {
    if (prevY >= d.h - 1e-3 && y <= d.h + 1e-9 && d.h > (g ?? -Infinity) && overDeck(x, z, d)) g = d.h;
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

/**
 * Push a player circle out of any pillar it overlaps (circle treated as an axis box, minimum
 * penetration axis wins). Returns the corrected [x, z]; below the pillar top it is always solid.
 */
export function resolvePillars(x, z, rad, y) {
  for (const p of PILLARS) {
    if (y > p.h) continue;
    const dx = x - p.x;
    const dz = z - p.z;
    const px = p.hw + rad - Math.abs(dx);
    const pz = p.hd + rad - Math.abs(dz);
    if (px <= 0 || pz <= 0) continue;
    if (px < pz) x += dx < 0 ? -px : px;
    else z += dz < 0 ? -pz : pz;
  }
  return [x, z];
}

/**
 * Bullet-vs-pillar probe: when the bullet sphere overlaps a pillar box, return the reflection
 * normal of the minimum-penetration face ([nx, nz]) or null. Bullets ignore pillar tops (they fly low).
 */
export function pillarNormal(x, z, r) {
  for (const p of PILLARS) {
    const dx = x - p.x;
    const dz = z - p.z;
    const px = p.hw + r - Math.abs(dx);
    const pz = p.hd + r - Math.abs(dz);
    if (px <= 0 || pz <= 0) continue;
    return px < pz ? [dx < 0 ? -1 : 1, 0] : [0, dz < 0 ? -1 : 1];
  }
  return null;
}

/** Shortest signed angle from a to b, wrapped into [-π, π] — homing steering needs it every substep. */
export function angleDelta(a, b) {
  return ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
}