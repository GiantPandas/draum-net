// The card pool. Cards permanently modify a player's weapon stats or body for the rest of the
// match (the catch-up engine: losers draft, builds accumulate, first to 3 rounds wins).
// `w` entries modify WEAPON: numbers multiply, except bounces/spread/count which add; booleans set.
// `p` entries modify player stats: maxhp/lifetap/speedAdd add, jumpMul multiplies.

import { WEAPON, HP, BLOCK } from './level.js';

export const CARD_POOL = [
  // Bullet cards — modify the projectile lifecycle (see Rounds2d.md §3). Balance pass 2026-12-19
  // (REQ-026, author playtest: "dmg reducing in exchange for features ... feels unfair"): feature
  // cards keep the VANILLA trade-offs, not invented damage cuts — Poison is +60% damage (vanilla
  // Rounds2d.md §3B), Ricochet/Explosive carry no damage cut (Explosive pays fire rate, mirroring
  // vanilla's attack-speed cost); multi-shot cards already total above base per volley.
  // Fastball: interval ×2 = fire rate halved (vanilla "attack speed -50%"). The old ×0.5 was a
  // sign flip that DOUBLED the fire rate — the card's own desc and Rounds2d.md §3B both say slower
  // (REQ-027, author call 2026-12-19).
  { id: 'fastball', name: 'Fastball', desc: '+150% bullet speed, half fire rate', w: { speed: 2.5, interval: 2 } },
  { id: 'bigbullet', name: 'Big Bullet', desc: 'Much bigger bullets — easier to land hits', w: { radius: 2.2 } },
  { id: 'ricochet', name: 'Ricochet', desc: '+2 bounces off pillars (half speed per bounce)', w: { bounces: 2 } },
  // Re-targeting needs a bounce first — grant one so the card works standalone (ricochet stacks on top).
  { id: 'targetbounce', name: 'Target Bounce', desc: '+1 bounce off pillars; each bounce re-aims at the nearest enemy', w: { homing: true, bounces: 1 } },
  { id: 'explosive', name: 'Explosive Bullets', desc: 'Bullets explode on impact — slower fire rate', w: { explosive: true, interval: 1.5 } },
  { id: 'poison', name: 'Poison', desc: 'Bullets deal their damage over time instead of on impact — +60% damage', w: { poison: true, dmg: 1.6 } },
  { id: 'barrage', name: 'Barrage', desc: '+2 bullets per shot in a wide spread, -45% damage each', w: { count: 2, spread: 0.16, dmg: 0.55 } },
  { id: 'heavyrounds', name: 'Heavy Rounds', desc: '+50% damage, slower fire rate', w: { dmg: 1.5, interval: 1.35 } },
  { id: 'unstoppable', name: 'Unstoppable Force', desc: '+80% knockback dealt', w: { knock: 1.8 } },
  { id: 'longrange', name: 'Long Range', desc: '+60% bullet range (they live longer)', w: { life: 1.6 } },
  { id: 'glass', name: 'Glass Cannon', desc: '+60% damage, -30 max health', w: { dmg: 1.6 }, p: { maxhp: -30 } },

  // Passive utility cards — persistent character attributes.
  { id: 'extrahealth', name: 'Extra Health', desc: '+25 max health and heal 25', p: { maxhp: 25, heal: 25 } },
  { id: 'swiftfeet', name: 'Swift Feet', desc: '+15% movement speed', p: { speedAdd: 0.15 } },
  { id: 'leaping', name: 'Leaping', desc: '+20% jump height', p: { jumpMul: 1.2 } },
  { id: 'lifetap', name: 'Lifetap', desc: 'Heal 2 health for every bullet you hit with', p: { lifetap: 2 } },
  { id: 'beetle', name: 'Beetle', desc: 'Regenerate 2 health per second', p: { regen: 2 } },
  { id: 'killer', name: 'Killer Instinct', desc: '25% of your hits crit for double damage', p: { crit: 0.25, critMul: 2 } },
  { id: 'immovable', name: 'Immovable Object', desc: 'Knockback taken is 75% weaker', p: { knockResist: 0.25 } },
  { id: 'secondwind', name: 'Second Wind', desc: '+35% movement speed below half health', p: { lowHpSpeed: 1.35 } },
  { id: 'deadeye', name: 'Deadeye', desc: 'Up to +40% damage as your magazine drains', p: { deadeye: 0.4 } },
  { id: 'moonboots', name: 'Moon Boots', desc: 'Lower gravity — floatier, longer jumps', p: { gravMul: 0.7 } },

  // Reload-tied synergy cards — offense rhythm feeding the defensive bank (family grows from here).
  { id: 'battery', name: 'Battery', desc: 'Reload one block charge every time your weapon reloads', p: { reloadCharge: 1 } },
  { id: 'mending', name: 'Mending Reload', desc: 'Heal 10 health every time your weapon reloads', p: { reloadHeal: 10 } },

  // Block family — the bubble's own window, refill and bank (all pure data in computeStats).
  { id: 'vengeance', name: 'Vengeance', desc: 'Parried rounds deal +60% damage', p: { parryDmg: 1.6 } },
  { id: 'bigshield', name: 'Big Shield', desc: '+40% block bubble radius', p: { blockR: 1.4 } },
  { id: 'quickcharge', name: 'Quick Charge', desc: 'Your block bank reloads 30% faster', p: { blockRl: 0.7 } },
  { id: 'backupcell', name: 'Backup Cell', desc: '+1 block charge banked (starts full)', p: { blockBank: 1 } },
];

/** Derive the full stat block a build produces. Pure: same build, same stats, in every tab. */
export function computeStats(build) {
  const w = { ...WEAPON };
  // body + block stats ride the p-bag — every card here is pure data the sim reads (no wire, no events).
  // Multiplier stats start at 1, additive ones at 0; accumulation rules below match each card's math.
  const p = {
    maxhp: HP, speedMul: 1, jumpMul: 1, lifetap: 0, regen: 0,
    crit: 0, critMul: 1, knockResist: 1, lowHpSpeed: 1, gravMul: 1, deadeye: 0,
    reloadCharge: 0, reloadHeal: 0, parryDmg: 1,
    blockT: BLOCK.t, blockRl: BLOCK.rl, blockBank: BLOCK.bank, blockR: 1,
  };
  for (const id of build) {
    const c = CARD_POOL.find((k) => k.id === id);
    if (!c) continue;
    if (c.w) {
      for (const [k, v] of Object.entries(c.w)) {
        if (typeof v === 'boolean') w[k] = v;
        else if (k === 'bounces' || k === 'spread' || k === 'count') w[k] += v;
        else w[k] *= v;
      }
    }
    if (c.p) {
      // additive stats add, multipliers multiply — the same two-rule discipline as the weapon bag
      if (c.p.maxhp != null) p.maxhp += c.p.maxhp;
      if (c.p.speedAdd) p.speedMul += c.p.speedAdd;
      if (c.p.jumpMul) p.jumpMul *= c.p.jumpMul;
      if (c.p.lifetap) p.lifetap += c.p.lifetap;
      if (c.p.regen) p.regen += c.p.regen;
      if (c.p.crit != null) p.crit += c.p.crit;
      if (c.p.critMul != null) p.critMul *= c.p.critMul;
      if (c.p.knockResist != null) p.knockResist *= c.p.knockResist;
      if (c.p.lowHpSpeed != null) p.lowHpSpeed *= c.p.lowHpSpeed;
      if (c.p.gravMul != null) p.gravMul *= c.p.gravMul;
      if (c.p.deadeye) p.deadeye += c.p.deadeye;
      if (c.p.reloadCharge) p.reloadCharge += c.p.reloadCharge;
      if (c.p.reloadHeal) p.reloadHeal += c.p.reloadHeal;
      if (c.p.parryDmg != null) p.parryDmg *= c.p.parryDmg;
      if (c.p.blockT) p.blockT += c.p.blockT;
      if (c.p.blockRl != null) p.blockRl *= c.p.blockRl;
      if (c.p.blockBank) p.blockBank += c.p.blockBank;
      if (c.p.blockR != null) p.blockR *= c.p.blockR;
    }
  }
  return { w, p };
}

export function cardName(id) {
  return CARD_POOL.find((c) => c.id === id)?.name ?? id;
}