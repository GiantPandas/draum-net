// The character roster for the select screen — pure data + sanitisation, the cosmetics.js sibling.
// Design rule (same as cosmetics): characters NEVER touch the simulation. Nothing here can make a
// shot hit harder, a hitbox wider or a jump higher — every entry renders at PLAYER_H (the rigged
// avatars measure their bounding box at build time and scale to fit, POLISH-PLAN §O), and the
// whole axis is render-only state that travels in one additive snapshot field (`ch`).
//
// The rigged six share ONE animation bank, merged at runtime (rigged_avatar.js clipLib): SpaceChad's
// 84-clip library is the base, and the ActionForge bring-along set (assets/import/austrim0.clips.js —
// 20 play-in-place clips, root motion flattened at export) aliases over the locomotion/idle/jump
// states for the whole roster. Both rigs share the same 73 bone names (verified bone-by-bone at
// import, POLISH-PLAN §O), so every clip binds on every body — load the character's asset, run the
// merged bank through an AnimationMixer on its root.
//
// `load` is a static dynamic-import thunk per character: literal paths the bundler can walk
// (a variable-path import() would break the dist-site build — the vendor/engine walk learned
// that lesson the hard way with three/addons).

export const CHARACTERS = [
  {
    id: 'noodle', name: 'Noodle', kind: 'noodle', emoji: '🔵',
    blurb: 'The house blob — sphere head, noodle limbs, Pac-Man mouth. Talk reads on the jaw.',
    load: () => import('../assets/noodle.asset.js'),
  },
  {
    id: 'spacechad', name: 'SpaceChad', kind: 'rigged', emoji: '🚀',
    blurb: 'The full rig the library was cut for — pistol, shield, dance, the works.',
    load: () => import('../assets/spacechad.asset.js'),
  },
  {
    id: 'raver', name: 'Raver', kind: 'rigged', emoji: '🪩',
    blurb: 'Rest-pose rig, full animation library — the dance loop was practically commissioned.',
    load: () => import('../assets/import/raver-rest-pose-rigged.asset.js'),
  },
  {
    id: 'beefytommy', name: 'Beefy Tommy', kind: 'rigged', emoji: '💪',
    blurb: 'Wide load, same 73 bones. Hits read harder on a bigger silhouette.',
    load: () => import('../assets/import/beefytommy-rest-pose-rigged.asset.js'),
  },
  {
    id: 'coolduck', name: 'Cool Duck', kind: 'rigged', emoji: '🦆',
    blurb: 'Quacks under fire — every clip in the bank rides the shared skeleton.',
    load: () => import('../assets/import/coolduck-rest-pose-rigged.asset.js'),
  },
  {
    id: 'kite', name: 'Kite', kind: 'rigged', emoji: '🪁',
    blurb: 'Light on its feet; the jog and jump clips were made for this one.',
    load: () => import('../assets/import/kite-rest-pose-rigged.asset.js'),
  },
  {
    id: 'austrim0', name: 'Austrim0', kind: 'rigged', emoji: '🤖',
    blurb: 'The ActionForge bring-along — a full tactical rig on the merged 20-clip bank, takeoff-and-landing baked into the jump.',
    load: () => import('../assets/import/austrim0.asset.js'),
  },
];

export const DEFAULT_CHAR = 'noodle'; // §O: the noodle stays the default; the rest are opt-in swaps

const charIds = new Set(CHARACTERS.map((c) => c.id));

/** Reduce untrusted input (a wire message or a localStorage blob) to a valid character id. */
export function sanitizeChar(raw) {
  return typeof raw === 'string' && charIds.has(raw) ? raw : DEFAULT_CHAR;
}

export function charById(id) {
  return CHARACTERS.find((c) => c.id === sanitizeChar(id)) ?? CHARACTERS[0];
}