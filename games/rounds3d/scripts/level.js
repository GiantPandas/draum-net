// Level + rules constants shared by the scene (layout) and the game scripts (rules). One source of truth.
// Arena: a floating circular island with three jump-only satellite platforms, two ricochet pillars,
// open edges — knockback or a missed jump means a fall death (ring-out).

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
// Cooldown and reload are ONE thing: the bank refills at a reload cadence (bank starts at 1, so
// "cooldown" is just time-to-next-reload). Cards later modify t (bubble window), rl (reload
// seconds) and bank (capacity) via stats.p — block cards read exactly like weapon cards.
export const BLOCK = {
  r: 1.6,        // bubble radius around the blocker's chest, world units
  t: 0.35,       // active window — a split second (cards extend it)
  rl: 5,         // reload seconds: one fresh charge lands in the bank every this many seconds
  bank: 1,       // charges stored; starts full and refills at cadence rl (cards raise the cap)
  speedMul: 2.0, // parried rounds relaunch at this × weapon speed — your own round, coming back faster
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

// Arena footprint. Everything is walkable ground at y=0 inside these circles.
export const ISLAND = { x: 0, z: 0, r: 12 };
export const SATS = [
  { x: 16.9, z: 9.75, r: 3.5 },
  { x: -16.9, z: 9.75, r: 3.5 },
  { x: 0, z: -19.5, r: 3.5 },
];

// Solid pillars on the main island: tall enough that jumps cannot clear them, box colliders bullets bounce off.
export const PILLARS = [
  { x: 7.5, z: -6, hw: 0.9, hd: 0.9, h: 4.5 },
  { x: -9, z: 6, hw: 0.9, hd: 0.9, h: 4.5 },
];

// Spawn slots on a ring of the main island (ids map to slots modulo the list length).
export const SPAWNS = [
  [7.86, 3.25], [3.25, 7.86], [-3.25, 7.86], [-7.86, 3.25],
  [-7.86, -3.25], [-3.25, -7.86], [3.25, -7.86], [7.86, -3.25],
];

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