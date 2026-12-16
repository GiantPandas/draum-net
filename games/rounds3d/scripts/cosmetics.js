// The cosmetic catalogue and the local locker. Pure data + sanitisation, ported from BassSpace
// Brawl's src/shared/cosmetics.ts (same design rule: cosmetics never touch the simulation —
// nothing here can make a shot hit harder). Skins recolour the avatar's jacket/body/nose; hats
// are procedural geometry that rides the head bone. Currency (💰 bucks) is earned by winning
// rounds and stored locally per player, exactly like the BassSpace locker.

export const SKINS = [
  { id: 'classic', name: 'Classic', price: 0 },
  { id: 'melon', name: 'Melon', price: 150, jacket: '#e34a3f', body: '#7cc24b', nose: '#fff1d6' },
  { id: 'berry', name: 'Berry', price: 200, jacket: '#7a4fd3', body: '#ff9ec4', nose: '#ffe3f0' },
  { id: 'citrus', name: 'Citrus', price: 200, jacket: '#ff8c1a', body: '#ffd94a', nose: '#fff4d6' },
  { id: 'slime', name: 'Slime', price: 250, jacket: '#46c93b', body: '#1f7a3d', nose: '#d9ffd6' },
  { id: 'midnight', name: 'Midnight', price: 350, jacket: '#2b3a67', body: '#55617a', nose: '#cfd8ea' },
];

export const HATS = [
  { id: 'cap', name: 'Baseball Cap', price: 100 },
  { id: 'party', name: 'Party Cone', price: 150 },
  { id: 'tophat', name: 'Top Hat', price: 250 },
  { id: 'halo', name: 'Halo', price: 400 },
];

export const DEFAULT_COSMETICS = { skin: 'classic', hat: null };

const skinIds = new Set(SKINS.map((s) => s.id));
const hatIds = new Set(HATS.map((h) => h.id));

/** Reduce untrusted input (a wire message or a localStorage blob) to a valid Cosmetics value. */
export function sanitizeCosmetics(raw) {
  const out = { ...DEFAULT_COSMETICS };
  if (typeof raw !== 'object' || raw === null) return out;
  if (typeof raw.skin === 'string' && skinIds.has(raw.skin)) out.skin = raw.skin;
  if (raw.hat === null || typeof raw.hat === 'string' && hatIds.has(raw.hat)) out.hat = raw.hat ?? null;
  return out;
}

// ---- the local locker: bucks + owned items + what you wear, per browser ------------------------

const STORE_KEY = 'r3d.locker';
export const WIN_BUCKS = 100;   // a round won
export const MATCH_BUCKS = 250; // a match won on top of the round prizes

/** Load this tab's locker, or a fresh one. Never throws: private-mode browsers get defaults. */
export function loadLocker() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null');
    const owned = { skins: ['classic'], hats: [] };
    // the store nests owned lists under `owned` (flat top-level arrays are accepted as legacy)
    const src = raw?.owned ?? raw;
    if (Array.isArray(src?.skins)) for (const s of src.skins) if (skinIds.has(s)) owned.skins.push(s);
    if (Array.isArray(src?.hats)) for (const h of src.hats) if (hatIds.has(h)) owned.hats.push(h);
    owned.skins = [...new Set(owned.skins)];
    owned.hats = [...new Set(owned.hats)];
    const bucks = Number.isFinite(raw?.bucks) ? Math.max(0, Math.floor(raw.bucks)) : 0;
    return { bucks, owned, equipped: sanitizeCosmetics(raw?.equipped) };
  } catch {
    return { bucks: 0, owned: { skins: ['classic'], hats: [] }, equipped: { ...DEFAULT_COSMETICS } };
  }
}

export function saveLocker(locker) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(locker));
  } catch {
    // private mode: the locker lives for this page load only
  }
}