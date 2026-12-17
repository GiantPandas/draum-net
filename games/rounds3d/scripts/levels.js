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
      { x: -5, z: -7, hw: 0.9, hd: 0.9, h: 4.5 }, // REQ-004: southwest cover between the spawn ring and the rim
    ],
    // east stair-up: two jumpable tiers with a small gap between them (walk the seam, hop the rise)
    decks: [
      { x: 8.4, z: -1.0, hw: 1.2, hd: 1.2, h: 0.7 },
      { x: 10.95, z: -2.6, hw: 1.2, hd: 1.2, h: 1.4 },
      { x: 6, z: 6.5, hw: 1.1, hd: 1.1, h: 0.8 }, // REQ-004: northeast hop platform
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
      { x: 0, z: -7, hw: 0.8, hd: 0.8, h: 4.5 }, // REQ-004: south guard covering the open approach
    ],
    // the middle climb: two tiers stepping north from the open south approach — a lookout over the compass
    decks: [
      { x: 0, z: 2.9, hw: 1.6, hd: 1.6, h: 0.7 },
      { x: 0, z: 6.2, hw: 1.4, hd: 1.4, h: 1.3 },
      { x: 7, z: 0, hw: 1.0, hd: 1.0, h: 0.8 }, // REQ-004: east hop platform off the compass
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
      { x: 4.6, z: 0, hw: 1.0, hd: 1.0, h: 0.9 }, // REQ-004: east mid-lane gallery (diagonals + mid-N are wall-blocked)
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
      { x: -4, z: -4, hw: 0.7, hd: 0.7, h: 4.5 }, // REQ-004: a little cover so the throne fight isn't pure exposure
    ],
    // a west viewing deck for the throne fight + an east pad: launch off it and steer the long way to the far platforms
    decks: [
      { x: -6.8, z: 1.6, hw: 1.2, hd: 1.2, h: 0.8 },
      { x: 4, z: 4, hw: 0.9, hd: 0.9, h: 0.8 }, // REQ-004: north-east hop deck toward the far platforms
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
      { x: 0, z: -9, hw: 1.0, hd: 1.0, h: 5 }, // REQ-004: south bastion post
    ],
    // bastion flanks beside two corners (jump up for the high angle) + a center pad over the keep floor
    decks: [
      { x: 10.6, z: 3.4, hw: 1.0, hd: 1.0, h: 0.9 },
      { x: -10.6, z: -3.4, hw: 1.0, hd: 1.0, h: 0.9 },
      { x: 0, z: 8, hw: 1.2, hd: 1.2, h: 0.9 }, // REQ-004: north bastion flank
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
      { x: 0, z: 5.5, hw: 1.0, hd: 1.0, h: 1.0 }, // REQ-004: north hop slab between the mesa and the rim posts
      { x: -5.5, z: 0, hw: 1.0, hd: 1.0, h: 1.0 }, // REQ-004: west hop slab
    ],
    pads: [{ x: 0, z: -6.6, r: 1.1 }],
    spawns: null, // spawnRing(5.5)
  },
  // --- REQ-006 (2026-12-17): four new arenas so the per-round rotation cycles a wider pool -------
  {
    id: 'spire', name: 'The Spire',
    desc: 'a tall central spire ringed by climbing decks — take the high ground or get stuck at the base',
    island: { x: 0, z: 0, r: 10.5 },
    sats: [],
    pillars: [
      { x: 0, z: 0, hw: 1.3, hd: 1.3, h: 5 }, // the spire: tall central cover + landmark
      { x: 6, z: 6, hw: 0.8, hd: 0.8, h: 4.5 }, // diagonal cover
      { x: -6, z: -6, hw: 0.8, hd: 0.8, h: 4.5 },
    ],
    // a climbing ring around the spire — hop tier to tier for the high angle
    decks: [
      { x: 3.2, z: 0, hw: 1.0, hd: 1.0, h: 0.8 },
      { x: 0, z: 3.2, hw: 1.0, hd: 1.0, h: 1.2 },
      { x: -3.2, z: 0, hw: 1.0, hd: 1.0, h: 1.6 },
      { x: 0, z: -3.2, hw: 1.0, hd: 1.0, h: 1.2 },
    ],
    pads: [{ x: 0, z: -6, r: 1.1 }],
    spawns: null, // spawnRing(8)
  },
  {
    id: 'canyon', name: 'The Canyon',
    desc: 'twin walls carve a central firing lane — flank around, or funnel straight in',
    island: { x: 0, z: 0, r: 12 },
    sats: [],
    pillars: [
      { x: -4.5, z: 0, hw: 0.9, hd: 5.5, h: 4.5 }, // west wall
      { x: 4.5, z: 0, hw: 0.9, hd: 5.5, h: 4.5 }, // east wall
      { x: 0, z: 8, hw: 2.5, hd: 0.8, h: 4.5 }, // north barrier
      { x: 0, z: -8, hw: 2.5, hd: 0.8, h: 4.5 }, // south barrier
    ],
    decks: [
      { x: 0, z: 0, hw: 1.2, hd: 1.2, h: 0.9 }, // central platform mid-lane
    ],
    pads: [{ x: 0, z: -4, r: 1.1 }],
    spawns: null, // spawnRing(8.5)
  },
  {
    id: 'gardens', name: 'The Gardens',
    desc: 'a garden of stepping decks — keep hopping, keep hitting, never stand still',
    island: { x: 0, z: 0, r: 10 },
    sats: [],
    pillars: [
      { x: 0, z: 0, hw: 0.9, hd: 0.9, h: 4.5 }, // the central tree
    ],
    // stepping-stone decks scattered at hop-able heights — verticality without a tower
    decks: [
      { x: 4, z: 4, hw: 1.0, hd: 1.0, h: 0.8 },
      { x: -4, z: 4, hw: 1.0, hd: 1.0, h: 1.0 },
      { x: 4, z: -4, hw: 1.0, hd: 1.0, h: 1.2 },
      { x: -4, z: -4, hw: 1.0, hd: 1.0, h: 0.9 },
      { x: 0, z: 6.5, hw: 0.9, hd: 0.9, h: 1.4 },
      { x: 0, z: -6.5, hw: 0.9, hd: 0.9, h: 1.0 },
    ],
    pads: [{ x: 5.5, z: 0, r: 1.1 }],
    spawns: null, // spawnRing(7.5)
  },
  {
    id: 'colosseum', name: 'The Colosseum',
    desc: 'an open bowl with a rim colonnade and a central mesa — duels at every range',
    island: { x: 0, z: 0, r: 13 },
    sats: [],
    pillars: [
      // six posts one jump behind the rim: colonnade cover
      { x: 10, z: 0, hw: 0.7, hd: 0.7, h: 4.5 },
      { x: 5, z: 8.66, hw: 0.7, hd: 0.7, h: 4.5 },
      { x: -5, z: 8.66, hw: 0.7, hd: 0.7, h: 4.5 },
      { x: -10, z: 0, hw: 0.7, hd: 0.7, h: 4.5 },
      { x: -5, z: -8.66, hw: 0.7, hd: 0.7, h: 4.5 },
      { x: 5, z: -8.66, hw: 0.7, hd: 0.7, h: 4.5 },
    ],
    decks: [
      { x: 0, z: 0, hw: 2.0, hd: 2.0, h: 1.2 }, // the central mesa
    ],
    pads: [{ x: 0, z: -6.5, r: 1.1 }],
    spawns: null, // spawnRing(7)
  },
];

// Author ask 2026-12-16: "scale the arenas up about 50% — a little more room to run around and dodge."
// One normalization pass at module load scales the runnable space ×1.5: island radius, pillar
// positions AND sizes (uniform keeps every clearance proportional — spawn-slot-to-wall margins,
// lane widths, cover distances), and spawn-ring radii. Satellites are the exception: the edge gap
// must stay inside one jump (MAX_JUMP_GAP), so their centers scale in direction but any gap wider
// than SAT_GAP_MAX is clamped back in — a uniformly scaled satellite ring becomes unreachable
// scenery. Sizes never change; only the floor plan grows.
// REQ-004 (2026-12-17): "even bigger" — 1.5 -> 1.7 on top of the original 50% bump. Enlarging is
// gate-safe: every clearance threshold is ABSOLUTE (player radius, rim curb, pad spacing) while all
// distances scale, so a bigger floor only widens margins. Heights, jump apex and pad launch do NOT
// scale (physics constants) — verticality stays reachable. Satellites still clamp to one jump.
const ARENA_SCALE = 1.7;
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

const SPAWN_RADII = {
  ring: 8.5, crossfire: 7.5, maze: 8.5, highlands: 5.2, fortress: 9.5, quarry: 5.5,
  spire: 8, canyon: 8.5, gardens: 7.5, colosseum: 7, // REQ-006 new arenas
};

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
  // REQ-006 new arenas — each a distinct biome so the wider rotation pool never repeats a look
  spire: { grass: '#90a0b8', sat: '#8ca0b4', stone: '#8890a8', rock: '#687088' }, // dusk tower — cool violet-steel, deep blue-green
  canyon: { grass: '#d8b088', sat: '#d4a880', stone: '#c89878', rock: '#b07858' }, // red rock — sandy floor, burnt-sienna walls
  gardens: { grass: '#88d890', sat: '#84d488', stone: '#a8c0a0', rock: '#88a880' }, // lush — vivid green, mossy stone
  colosseum: { grass: '#e8e0c8', sat: '#e4dcc4', stone: '#d8d0b8', rock: '#c0b8a0' }, // sun-bleached marble — pale sand, warm stone
};
for (const lv of LEVELS) lv.palette = PALETTES[lv.id] ?? { grass: '#ffffff', sat: '#ffffff', stone: '#ffffff', rock: '#ffffff' };

/** Fill in each level's spawn ring once at module load (data stays declarative above; radii scale
 *  with ARENA_SCALE so slots keep their proportional distance from the rim). */
for (const lv of LEVELS) {
  if (lv.spawns === null) lv.spawns = spawnRing((SPAWN_RADII[lv.id] ?? 8) * ARENA_SCALE);
}

export const levelById = (id) => LEVELS.find((l) => l.id === id) ?? LEVELS[0];