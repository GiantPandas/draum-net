// Level + rules constants shared by the scene (layout) and the game scripts (rules). One source of truth.
export const SPEED = 6;      // units per second; top speed everyone integrates at
export const MOVE = { approach: 18, walk: SPEED, sprint: SPEED, crouch: SPEED * 0.5 }; // controller plugin tuning (friendslop motor model)
export const FIELD = 19;     // playfield half-size; positions clamp to +/-FIELD
export const PICKUP = 1.2;   // horizontal pickup radius, checked by the authority only
export const WIN_SCORE = 10; // coins to win a round
export const COIN_RESPAWN_MS = 5000; // taken coins return after this, at an authority-chosen spot
// Client render delay for remote actors: ~1.6 snapshot intervals behind the newest — smooth, bounded lag.
// 20 Hz arrivals must not read as 20 Hz motion (see the interp plugin; rounds3d paid this bug twice).
export const INTERP_DELAY = 0.08;
export const SNAP_HZ = 20;
export const INPUT_HZ = 30;

// Spawn slots, one per player actor (ids map to slots modulo the list length)
export const SPAWNS = [
  [0, -8], [6, -6], [-6, -6], [8, 2], [-8, 2], [4, 8], [-4, 8], [0, 10],
];

// Coin positions (x, z). The scene builds one coin marker per entry; ids are 1-based indices.
export const COIN_POS = [
  [3, 0], [-3, 0], [0, 4], [5, 5], [-5, 5], [7, -3], [-7, -3],
  [0, -4], [4, -8], [-4, -8], [8, 6], [-8, 6],
];