// Cosmetics plugin — sanitized looks + a local locker economy. Lifted from RaverRounds3D's proven
// rig (itself descended from BassSpace Brawl's cosmetics.ts): cosmetics NEVER touch the simulation
// — nothing here can make a shot hit harder, and nothing here is authority truth until sanitized.
//
// Two halves, per the plugin contract:
//
// 1. AUTHORITY half (pure, unit-tested): `sanitizeCosmetics(raw, catalogue)` reduces any untrusted
//    value — a wire message or a localStorage blob — to a valid Cosmetics object. The game routes
//    its `{t:'cos'}` action request through this before stamping the snapshot field (invariant 1/4:
//    clients claim looks, the authority decides what looks exist). Looked-up ids only; unknown or
//    malformed values fall back to defaults silently — a bad claim changes nothing.
//
// 2. LOCAL locker (storage-injectable, unit-tested): `createLocker(...)` owns bucks + owned ids +
//    equipped cosmetics per browser. Games pass their catalogue and a storage object (localStorage
//    in the browser; a plain object in tests). Private-mode browsers get fresh lockers, never a
//    throw. The locker UI itself is per-game styling — documented as an html recipe, not shipped.
//
// Wire shape in a game: sanitise on the authority before the snapshot rides; apply on clients to
// whatever avatar/actor representation exists; persist locally. Render-only state (invariant 5):
// cosmetics ride the wire solely as sanitized id strings, never as geometry or colors.

/** Reduce untrusted input to a valid Cosmetics value against the game's catalogue. */
export function sanitizeCosmetics(raw, catalogue) {
  const defaults = { ...(catalogue.defaults ?? {}) };
  const out = { ...defaults };
  if (typeof raw !== 'object' || raw === null) return out;
  const skinIds = catalogue.skinIds ?? new Set(Object.keys(catalogue.skins ?? {}));
  const hatIds = catalogue.hatIds ?? new Set(Object.keys(catalogue.hats ?? {}));
  if (typeof raw.skin === 'string' && skinIds.has(raw.skin)) out.skin = raw.skin;
  if (raw.hat === null || (typeof raw.hat === 'string' && hatIds.has(raw.hat))) out.hat = raw.hat ?? null;
  return out;
}

/** Build id sets + a defaults object from a plain catalogue ({ skins: {id: ...}, hats: {...}, defaults }). */
export function catalogueIndex(catalogue) {
  return {
    ...catalogue,
    skinIds: new Set(Object.keys(catalogue.skins ?? {})),
    hatIds: new Set(Object.keys(catalogue.hats ?? {})),
  };
}

/**
 * The local locker: bucks earned by playing, owned ids, equipped cosmetics — per browser tab store.
 * `storage` is anything with getItem/setItem (localStorage in browsers; a Map-backed shim in tests).
 * Never throws: private-mode browsers get a fresh locker for the page load.
 */
export function createLocker({ storage, key = 'draum-net.locker', catalogue, startBucks = 0, defaultOwned } = {}) {
  const skinIds = catalogue.skinIds ?? new Set(Object.keys(catalogue.skins ?? {}));
  const hatIds = catalogue.hatIds ?? new Set(Object.keys(catalogue.hats ?? {}));
  // every game's cheapest skin is owned from day one; games can override the starting grant
  const freeSkin = defaultOwned?.skin ?? [...skinIds][0] ?? null;

  function fresh() {
    return { bucks: 0, owned: { skins: freeSkin ? [freeSkin] : [], hats: [] }, equipped: sanitizeCosmetics(null, catalogue) };
  }

  function load() {
    try {
      const raw = JSON.parse(storage?.getItem(key) ?? 'null');
      const base = fresh();
      if (!raw || typeof raw !== 'object') return base;
      base.bucks = Number.isFinite(raw.bucks) ? Math.max(0, Math.floor(raw.bucks)) : 0;
      const owned = raw.owned ?? {};
      if (Array.isArray(owned.skins)) base.owned.skins = [...new Set(owned.skins.filter((s) => skinIds.has(s)))];
      if (!base.owned.skins.length && freeSkin) base.owned.skins = [freeSkin];
      if (Array.isArray(owned.hats)) base.owned.hats = [...new Set(owned.hats.filter((h) => hatIds.has(h)))];
      base.equipped = sanitizeCosmetics(raw.equipped, catalogue);
      // defense in depth: equipped must also be OWNED — a tampered blob cannot wear unpurchased looks
      if (!base.owned.skins.includes(base.equipped.skin)) base.equipped.skin = freeSkin ?? base.equipped.skin;
      if (base.equipped.hat !== null && !base.owned.hats.includes(base.equipped.hat)) base.equipped.hat = null;
      return base;
    } catch {
      return fresh();
    }
  }

  function save(locker) {
    try {
      storage?.setItem(key, JSON.stringify(locker));
    } catch {
      // private mode: the locker lives for this page load only — by design
    }
  }

  const api = {
    load,
    save,
    /** Earnbucks; clamped at zero floor by load(), so no negative-wallet path exists. */
    addBucks(locker, n) {
      const next = { ...locker, bucks: Math.max(0, locker.bucks + Math.floor(n || 0)) };
      save(next);
      return next;
    },
    /** Buy an owned-list item if affordable and unowned. Returns the new locker unchanged when not. */
    buy(locker, kind, id) {
      const ids = kind === 'hat' ? hatIds : skinIds;
      const price = catalogue[kind === 'hat' ? 'hats' : 'skins']?.[id]?.price ?? 0;
      if (!ids.has(id) || locker.owned[kind === 'hat' ? 'hats' : 'skins'].includes(id) || locker.bucks < price) return locker;
      const next = { ...locker, bucks: locker.bucks - price, owned: { ...locker.owned, [kind === 'hat' ? 'hats' : 'skins']: [...locker.owned[kind === 'hat' ? 'hats' : 'skins'], id] } };
      save(next);
      return next;
    },
    /** Equip only what is owned — the locker enforces its own economy. */
    equip(locker, field, id) {
      const owned = field === 'hat' ? locker.owned.hats : locker.owned.skins;
      const valid = field === 'hat' ? (id === null || hatIds.has(id)) : skinIds.has(id);
      if (!valid || (field === 'hat' && id !== null && !owned.includes(id)) || (field !== 'hat' && !owned.includes(id))) return locker;
      const next = { ...locker, equipped: { ...locker.equipped, [field]: id } };
      save(next);
      return next;
    },
  };
  return api;
}

/**
 * Authority-side session: tracks each member's sanitized cosmetics for snapshot rides.
 * `route(id, raw)` validates a client's claim and returns the stamped value it should ride
 * snapshots under (never the raw claim). Bounded like every authority map — ids leave via forget().
 */
export function attachCosmetics(game, { catalogue } = {}) {
  const idx = catalogueIndex(catalogue);
  const byId = new Map();
  return {
    diag: { claims: 0, rejected: 0 },
    /** Validate a client claim; returns the sanitized value (defaults on junk). */
    route(id, raw) {
      this.diag.claims += 1;
      const clean = sanitizeCosmetics(raw, idx);
      const prev = byId.get(id);
      if (prev && JSON.stringify(prev) === JSON.stringify(clean)) return clean; // unchanged: no snapshot churn
      const suspicious = typeof raw === 'object' && raw !== null &&
        (('skin' in raw && !idx.skinIds.has(raw.skin)) || ('hat' in raw && raw.hat !== null && !idx.hatIds.has(raw.hat)));
      if (suspicious) this.diag.rejected += 1; // counted, silently defaulted — invariant 4: a denied claim changes nothing
      byId.set(id, clean);
      return clean;
    },
    /** What id `id` rides snapshots under (defaults until its first claim). */
    value(id) {
      return byId.get(id) ?? sanitizeCosmetics(null, idx);
    },
    forget(id) {
      byId.delete(id);
    },
    dispose() {
      byId.clear();
    },
  };
}