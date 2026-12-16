// Arena layouts — one per playable level. The scene builds EVERY level's geometry once as a hidden
// group; the authority broadcasts the active level id (snapshot scalar `lv`, additive) and each tab
// toggles visibility + swaps the physics bindings identically (shared data, nothing synced per-node).
//
// Layout grammar the sim understands: circular island(s), satellite platforms (jump gaps only —
// keep edge-to-edge ≤ 4.5u or the jump can't clear it: apex ≈ 1.8u, airtime ≈ 0.76s at SPEED 8),
// box pillars (side-solid below h; never walkable on top — vertical movement doesn't resolve them).
// Spawns are ring points; ids map to slots modulo the list length, so 8 keeps the rig pool exact.

export const LEVELS = [
  {
    id: 'ring', name: 'The Ring',
    desc: 'the original island — three jump-only satellites, two ricochet pillars',
    island: { x: 0, z: 0, r: 12 },
    sats: [
      { x: 16.9, z: 9.75, r: 3.5 },
      { x: -16.9, z: 9.75, r: 3.5 },
      { x: 0, z: -19.5, r: 3.5 },
    ],
    pillars: [
      { x: 7.5, z: -6, hw: 0.9, hd: 0.9, h: 4.5 },
      { x: -9, z: 6, hw: 0.9, hd: 0.9, h: 4.5 },
    ],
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
    spawns: null, // spawnRing(5.5)
  },
];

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

/** Fill in each level's spawn ring once at module load (data stays declarative above). */
for (const lv of LEVELS) {
  if (lv.spawns === null) lv.spawns = spawnRing(SPAWN_RADII[lv.id] ?? 8);
}

export const levelById = (id) => LEVELS.find((l) => l.id === id) ?? LEVELS[0];