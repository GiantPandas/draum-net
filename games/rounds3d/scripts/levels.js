// Arena layouts — one per playable level. The scene builds EVERY level's geometry once as a hidden
// group; the authority broadcasts the active level id (snapshot scalar `lv`, additive) and each tab
// toggles visibility + swaps the physics bindings identically (shared data, nothing synced per-node).
//
// Layout grammar the sim understands: circular island(s), satellite platforms (jump gaps only —
// keep edge-to-edge ≤ 4.5u or the jump can't clear it: apex ≈ 1.8u, airtime ≈ 0.76s at SPEED 8),
// box pillars (sides solid below h, TOPS LANDABLE — one-way catch like decks since BUG-006; a
// 4.5u top needs a pad (apex ≈ 4.5u) or a deck route, a ≤ 1.7u top is a plain jump), and decks
// (solid sides for grounded/falling players since BUG-007 — rising passes, tops catch from above).
// Spawns are ring points; ids map to slots modulo the list length, so 8 keeps the rig pool exact.

export const LEVELS = [
  {
    id: 'ring', name: 'The Ring',
    desc: 'the original island — three jump-only satellites, two ricochet pillars, an east stair-up and a launch pad',
    island: { x: 0, z: 0, r: 12 },
    sats: [
      { x: 16.9, z: 9.75, r: 3.5 },
      { x: -16.9, z: 9.75, r: 3.5 },
      { x: 0, z: -19.5, r: 3.5 },
    ],
    pillars: [
      { x: 7.5, z: -6, hw: 0.9, hd: 0.9, h: 4.5 },
      { x: -8.2, z: 5.47, hw: 0.9, hd: 0.9, h: 4.5 }, // scooted in: the old (-9,6) corner clipped through the rim curb (author note #4, 2026-12-16)
    ],
    // east stair-up: two jumpable tiers with a small gap between them (walk the seam, hop the rise)
    decks: [
      { x: 8.4, z: -1.0, hw: 1.2, hd: 1.2, h: 0.7 },
      { x: 10.95, z: -2.6, hw: 1.2, hd: 1.2, h: 1.4 },
    ],
    pads: [{ x: 3.4, z: -5.4, r: 1.1 }],
    spawns: null, // spawnRing(8.5) — filled by normalizeLevels below
  },
  {
    id: 'crossfire', name: 'Crossfire',
    desc: 'four satellites on the compass points, pillars guarding the middle',
    island: { x: 0, z: 0, r: 11 },
    sats: [
      { x: 16.5, z: 0, r: 3.2 },
      { x: -16.5, z: 0, r: 3.2 },
      { x: 0, z: 16.5, r: 3.2 },
      { x: 0, z: -16.5, r: 3.2 },
    ],
    pillars: [
      { x: 5, z: 5, hw: 0.8, hd: 0.8, h: 4.5 },
      { x: -5, z: 5, hw: 0.8, hd: 0.8, h: 4.5 },
      { x: 5, z: -5, hw: 0.8, hd: 0.8, h: 4.5 },
      { x: -5, z: -5, hw: 0.8, hd: 0.8, h: 4.5 },
    ],
    // the middle climb: two tiers stepping north from the open south approach — a lookout over the compass
    decks: [
      { x: 0, z: 2.9, hw: 1.6, hd: 1.6, h: 0.7 },
      { x: 0, z: 6.2, hw: 1.4, hd: 1.4, h: 1.3 },
    ],
    pads: [{ x: -2.8, z: -2.8, r: 1.1 }],
    spawns: null, // spawnRing(7.5)
  },
  {
    id: 'maze', name: 'The Maze',
    desc: 'no satellites — walls carve the island into firing lanes',
    island: { x: 0, z: 0, r: 11.5 },
    sats: [],
    pillars: [
      // bars sit clear of the 8.5 spawn ring (checked against every slot + player radius)
      { x: -6, z: -4.5, hw: 3.0, hd: 0.7, h: 4.5 },
      { x: 6, z: 4.5, hw: 3.0, hd: 0.7, h: 4.5 },
      { x: 0, z: 7, hw: 0.7, hd: 3.0, h: 4.5 },
      { x: 0, z: -7, hw: 0.7, hd: 3.0, h: 4.5 },
      { x: 0, z: 0, hw: 1.2, hd: 1.2, h: 4.5 },
    ],
    // two flank galleries on the diagonal lanes (jump up, fire along them) + a pad between center and the south bar
    decks: [
      { x: 4.6, z: -4.6, hw: 1.0, hd: 1.0, h: 0.9 },
      { x: -4.6, z: 4.6, hw: 1.0, hd: 1.0, h: 0.9 },
    ],
    pads: [{ x: 0, z: -2.6, r: 1.1 }],
    spawns: null, // spawnRing(8.5)
  },
  {
    id: 'highlands', name: 'Highlands',
    desc: 'a small throne island ringed by far platforms — ring-outs everywhere',
    island: { x: 0, z: 0, r: 7.5 },
    sats: [
      { x: 13, z: 4, r: 3 },
      { x: -13, z: 4, r: 3 },
      { x: 0, z: -13.5, r: 3 },
      { x: 8, z: -10, r: 2.6 },
    ],
    pillars: [
      { x: 0, z: 0, hw: 1.0, hd: 1.0, h: 4.5 },
    ],
    // a west viewing deck for the throne fight + an east pad: launch off it and steer the long way to the far platforms
    decks: [
      { x: -6.8, z: 1.6, hw: 1.2, hd: 1.2, h: 0.8 },
    ],
    pads: [{ x: 3.9, z: 0, r: 1.1 }],
    spawns: null, // spawnRing(5.2)
  },
  {
    id: 'fortress', name: 'Fortress',
    desc: 'a wide keep: corner bastions and a central tower, two landing pads',
    island: { x: 0, z: 0, r: 13.5 },
    sats: [
      { x: 18, z: 0, r: 3.5 },
      { x: -18, z: 0, r: 3.5 },
    ],
    pillars: [
      { x: 7.5, z: 7.5, hw: 1.6, hd: 1.6, h: 5 },
      { x: -7.5, z: 7.5, hw: 1.6, hd: 1.6, h: 5 },
      { x: 7.5, z: -7.5, hw: 1.6, hd: 1.6, h: 5 },
      { x: -7.5, z: -7.5, hw: 1.6, hd: 1.6, h: 5 },
      { x: 0, z: 0, hw: 1.8, hd: 1.8, h: 5 },
    ],
    // bastion flanks beside two corners (jump up for the high angle) + a center pad over the keep floor
    decks: [
      { x: 10.6, z: 3.4, hw: 1.0, hd: 1.0, h: 0.9 },
      { x: -10.6, z: -3.4, hw: 1.0, hd: 1.0, h: 0.9 },
    ],
    pads: [{ x: 0, z: -6, r: 1.1 }],
    spawns: null, // spawnRing(9.5)
  },
  {
    id: 'quarry', name: 'The Quarry',
    desc: 'a ring of cover at the rim, an open floor in the middle — duels at range',
    island: { x: 0, z: 0, r: 12.5 },
    sats: [],
    pillars: [
      // eight evenly spaced posts one jump-behind the rim: cover you can jump to but not over
      { x: 9, z: 0, hw: 0.7, hd: 0.7, h: 4.5 },
      { x: 6.36, z: 6.36, hw: 0.7, hd: 0.7, h: 4.5 },
      { x: 0, z: 9, hw: 0.7, hd: 0.7, h: 4.5 },
      { x: -6.36, z: 6.36, hw: 0.7, hd: 0.7, h: 4.5 },
      { x: -9, z: 0, hw: 0.7, hd: 0.7, h: 4.5 },
      { x: -6.36, z: -6.36, hw: 0.7, hd: 0.7, h: 4.5 },
      { x: 0, z: -9, hw: 0.7, hd: 0.7, h: 4.5 },
      { x: 6.36, z: -6.36, hw: 0.7, hd: 0.7, h: 4.5 },
    ],
    // the middle mesa: one jumpable slab in the open floor — duels get a vertical lane now — plus a south pad back to center speed
    decks: [
      { x: 0, z: 0, hw: 1.8, hd: 1.8, h: 1.2 },
    ],
    pads: [{ x: 0, z: -6.6, r: 1.1 }],
    spawns: null, // spawnRing(5.5)
  },
];

// Author ask 2026-12-16: "scale the arenas up about 50% — a little more room to run around and dodge."
// One normalization pass at module load scales the runnable space ×1.5: island radius, pillar
// positions AND sizes (uniform keeps every clearance proportional — spawn-slot-to-wall margins,
// lane widths, cover distances), and spawn-ring radii. Satellites are the exception: the edge gap
// must stay inside one jump (MAX_JUMP_GAP), so their centers scale in direction but any gap wider
// than SAT_GAP_MAX is clamped back in — a uniformly scaled satellite ring becomes unreachable
// scenery. Sizes never change; only the floor plan grows.
const ARENA_SCALE = 1.5;
const SAT_GAP_MAX = 4.0; // unit grammar allows MAX_JUMP_GAP (4.5); keep margin under it
{
  const r2 = (v) => Math.round(v * 100) / 100;
  for (const lv of LEVELS) {
    lv.island.r = r2(lv.island.r * ARENA_SCALE);
    for (const p of lv.pillars) {
      p.x = r2(p.x * ARENA_SCALE); p.z = r2(p.z * ARENA_SCALE);
      p.hw = r2(p.hw * ARENA_SCALE); p.hd = r2(p.hd * ARENA_SCALE);
    }
    // decks: footprint scales with the floor, HEIGHTS DO NOT — jump apex (≈1.8u) is a physics constant;
    // a scaled-up 1.4u deck would become unjumpable. Pads: position scales, size and launch stay put.
    for (const d of lv.decks ?? []) {
      d.x = r2(d.x * ARENA_SCALE); d.z = r2(d.z * ARENA_SCALE);
      d.hw = r2(d.hw * ARENA_SCALE); d.hd = r2(d.hd * ARENA_SCALE);
    }
    for (const p of lv.pads ?? []) {
      p.x = r2(p.x * ARENA_SCALE); p.z = r2(p.z * ARENA_SCALE);
    }
    for (const s of lv.sats) {
      s.x = r2(s.x * ARENA_SCALE); s.z = r2(s.z * ARENA_SCALE);
      const d = Math.hypot(s.x - lv.island.x, s.z - lv.island.z);
      if (d - s.r - lv.island.r > SAT_GAP_MAX) {
        const nd = lv.island.r + s.r + SAT_GAP_MAX; // pull toward the island, direction kept
        s.x = r2(lv.island.x + ((s.x - lv.island.x) / d) * nd);
        s.z = r2(lv.island.z + ((s.z - lv.island.z) / d) * nd);
      }
    }
  }
}

/** Even ring of n spawn points at radius r (same generator the original SPAWNS approximated). */
export function spawnRing(r, n = 8) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.PI / n; // offset so no slot sits on an axis seam
    out.push([Math.round(Math.cos(a) * r * 100) / 100, Math.round(Math.sin(a) * r * 100) / 100]);
  }
  return out;
}

const SPAWN_RADII = { ring: 8.5, crossfire: 7.5, maze: 8.5, highlands: 5.2, fortress: 9.5, quarry: 5.5 };

// Per-level color palettes (author ask 2026-12-17, REQ-005: "some texture variations between the
// levels"). Each entry is a FILTER tint the scene multiplies over the baked grass/stone/rock maps —
// keep the channels you want to preserve near 1.0 and modulate the rest, so a hue shifts instead of
// the surface darkening. ring stays the baseline (white = untouched); the others read as distinct
// biomes so a rotating match never feels like the same island twice. Unknown ids fall back to white.
export const PALETTES = {
  ring: { grass: '#ffffff', sat: '#ffffff', stone: '#ffffff', rock: '#ffffff' }, // baseline — the original look
  crossfire: { grass: '#e8e0a0', sat: '#e4dc98', stone: '#e0d0b0', rock: '#d0c0a0' }, // dry heat — sun-bleached olive, warm stone
  maze: { grass: '#a0d0c0', sat: '#9cccbd', stone: '#b0c0d0', rock: '#a0a8b8' }, // sterile cool — teal-green, cold slate
  highlands: { grass: '#c0e8d0', sat: '#bce5cc', stone: '#d0e0f0', rock: '#b0c0d0' }, // alpine — icy green, pale frost stone
  fortress: { grass: '#90a878', sat: '#8ca474', stone: '#909aa8', rock: '#707880' }, // moody keep — darker moss, gunmetal
  quarry: { grass: '#e0d090', sat: '#dcc98a', stone: '#d8b878', rock: '#c0a068' }, // sand pit — dry gold, sandstone
};
for (const lv of LEVELS) lv.palette = PALETTES[lv.id] ?? { grass: '#ffffff', sat: '#ffffff', stone: '#ffffff', rock: '#ffffff' };

/** Fill in each level's spawn ring once at module load (data stays declarative above; radii scale
 *  with ARENA_SCALE so slots keep their proportional distance from the rim). */
for (const lv of LEVELS) {
  if (lv.spawns === null) lv.spawns = spawnRing((SPAWN_RADII[lv.id] ?? 8) * ARENA_SCALE);
}

export const levelById = (id) => LEVELS.find((l) => l.id === id) ?? LEVELS[0];