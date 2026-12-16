// The card pool. Cards permanently modify a player's weapon stats or body for the rest of the
// match (the catch-up engine: losers draft, builds accumulate, first to 3 rounds wins).
// `w` entries modify WEAPON: numbers multiply, except bounces/spread/count which add; booleans set.
// `p` entries modify player stats: maxhp/lifetap/speedAdd add, jumpMul multiplies.

import { WEAPON, HP, BLOCK } from './level.js';

export const CARD_POOL = [
  // Bullet cards — modify the projectile lifecycle (see Rounds2d.md §3).
  { id: 'fastball', name: 'Fastball', desc: '+150% bullet speed, half fire rate', w: { speed: 2.5, interval: 0.5 } },
  { id: 'bigbullet', name: 'Big Bullet', desc: 'Much bigger bullets — easier to land hits', w: { radius: 2.2 } },
  { id: 'ricochet', name: 'Ricochet', desc: '+2 bounces off pillars (half speed per bounce), -15% damage', w: { bounces: 2, dmg: 0.85 } },
  // Homing guidance needs a bounce first — grant one so the card works standalone (ricochet stacks on top).
  { id: 'targetbounce', name: 'Target Bounce', desc: '+1 bounce off pillars; bounced bullets home toward the nearest enemy', w: { homing: true, bounces: 1 } },
  { id: 'explosive', name: 'Explosive Bullets', desc: 'Bullets explode on impact (-30% direct damage)', w: { explosive: true, dmg: 0.7 } },
  { id: 'poison', name: 'Poison', desc: 'Bullets poison their target (damage over time), -60% direct damage', w: { poison: true, dmg: 0.4 } },
  { id: 'barrage', name: 'Barrage', desc: '+2 bullets per shot in a wide spread, -45% damage each', w: { count: 2, spread: 0.16, dmg: 0.55 } },
  { id: 'heavyrounds', name: 'Heavy Rounds', desc: '+50% damage, slower fire rate', w: { dmg: 1.5, interval: 1.35 } },

  // Passive utility cards — persistent character attributes.
  { id: 'extrahealth', name: 'Extra Health', desc: '+25 max health and heal 25', p: { maxhp: 25, heal: 25 } },
  { id: 'swiftfeet', name: 'Swift Feet', desc: '+15% movement speed', p: { speedAdd: 0.15 } },
  { id: 'leaping', name: 'Leaping', desc: '+20% jump height', p: { jumpMul: 1.2 } },
  { id: 'lifetap', name: 'Lifetap', desc: 'Heal 2 health for every bullet you hit with', p: { lifetap: 2 } },

  // Reload-tied synergy cards — offense rhythm feeding the defensive bank (the family grows in phase 3+).
  { id: 'battery', name: 'Battery', desc: 'Reload one block charge every time your weapon reloads', p: { reloadCharge: 1 } },
];

/** Derive the full stat block a build produces. Pure: same build, same stats, in every tab. */
export function computeStats(build) {
  const w = { ...WEAPON };
  // block bubble stats ride the p-bag too — future block cards (longer window / faster reload /
  // bigger bank) are pure data: window and bank add, reload seconds multiply (0.8 = 20% faster)
  const p = { maxhp: HP, speedMul: 1, jumpMul: 1, lifetap: 0, reloadCharge: 0, blockT: BLOCK.t, blockRl: BLOCK.rl, blockBank: BLOCK.bank };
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
      if (c.p.maxhp) p.maxhp += c.p.maxhp;
      if (c.p.speedAdd) p.speedMul += c.p.speedAdd;
      if (c.p.jumpMul) p.jumpMul *= c.p.jumpMul;
      if (c.p.lifetap) p.lifetap += c.p.lifetap;
      if (c.p.reloadCharge) p.reloadCharge += c.p.reloadCharge;
      if (c.p.blockT) p.blockT += c.p.blockT;
      if (c.p.blockRl) p.blockRl *= c.p.blockRl;
      if (c.p.blockBank) p.blockBank += c.p.blockBank;
    }
  }
  return { w, p };
}

export function cardName(id) {
  return CARD_POOL.find((c) => c.id === id)?.name ?? id;
}