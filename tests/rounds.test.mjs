// Rounds 3D pure-rules lane, no browser: card stat derivation and homing steering convergence.
// Tuning regressions here (a dead card, a turn rate too weak to ever catch a moving foe) fail in
// seconds instead of needing a live match.
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeStats, CARD_POOL } from '../games/rounds3d/scripts/cards.js';
import { angleDelta, HOMING_TURN, HOMING_TIME, WEAPON, HP, PLAYER_R } from '../games/rounds3d/scripts/level.js';
import { LEVELS } from '../games/rounds3d/scripts/levels.js';

test('targetbounce works standalone — it grants the bounce that arms homing', () => {
  const { w } = computeStats(['targetbounce']);
  assert.equal(w.homing, true);
  assert.ok(w.bounces >= 1, '0 bounces: the bullet dies on the first pillar touch and homing can never arm');
});

test('ricochet stacks onto targetbounce', () => {
  const { w } = computeStats(['targetbounce', 'ricochet']);
  assert.equal(w.homing, true);
  assert.equal(w.bounces, 3); // 1 from targetbounce + 2 from ricochet
});

test('the block bank is a reload cadence, not a cooldown', () => {
  const base = computeStats([]).p;
  assert.equal(base.blockT, 0.35);   // a split-second window — brutal on purpose (author-confirmed)
  assert.equal(base.blockRl, 5);     // one charge per 5s — the cooldown IS the reload
  assert.equal(base.blockBank, 1);   // you spawn with one banked; empty = naked punishment, no buffering
});

test('battery recharges block charges on weapon reload; block cards stay pure data', () => {
  const p = computeStats(['battery']).p;
  assert.equal(p.reloadCharge, 1);
  // stacking two batteries doubles the recharge; block stat cards add/multiply their own knobs
  assert.equal(computeStats(['battery', 'battery']).p.reloadCharge, 2);
});

// The dead-card guard: a card that computes but never applies is this lane's whole reason to exist.
// Every pool entry must derive exactly its documented numbers (stacking included), so a re-tune or
// an accumulation-rule typo fails in milliseconds instead of in a live match nobody notices.
test('every card derives its documented stats', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
  const cases = [
    ['beetle', ({ p }) => near(p.regen, 2)],
    ['killer', ({ p }) => { near(p.crit, 0.25); near(p.critMul, 2); }],
    ['immovable', ({ p }) => near(p.knockResist, 0.25)],
    ['unstoppable', ({ w }) => near(w.knock, WEAPON.knock * 1.8)],
    ['secondwind', ({ p }) => near(p.lowHpSpeed, 1.35)],
    ['deadeye', ({ p }) => near(p.deadeye, 0.4)],
    ['moonboots', ({ p }) => near(p.gravMul, 0.7)],
    ['mending', ({ p }) => near(p.reloadHeal, 10)],
    ['vengeance', ({ p }) => near(p.parryDmg, 1.6)],
    ['bigshield', ({ p }) => near(p.blockR, 1.4)],
    ['quickcharge', ({ p }) => near(p.blockRl, 5 * 0.7)],
    ['backupcell', ({ p }) => near(p.blockBank, 2)], // base bank 1 + this card's +1
    ['longrange', ({ w }) => near(w.life, WEAPON.life * 1.6)],
    ['glass', ({ w, p }) => { near(w.dmg, WEAPON.dmg * 1.6); near(p.maxhp, HP - 30); }],
  ];
  for (const [id, check] of cases) check(computeStats([id]), id);
  // stacking: multipliers compound, additions accumulate (two of the same card in one build)
  near(computeStats(['immovable', 'immovable']).p.knockResist, 0.25 * 0.25);
  near(computeStats(['quickcharge', 'quickcharge']).p.blockRl, 5 * 0.7 * 0.7);
  assert.equal(computeStats(['backupcell', 'backupcell']).p.blockBank, 3); // base 1 + two cards' +1 each
});

test('the pool is renderable: unique ids, name and desc on every card', () => {
  const ids = new Set();
  for (const c of CARD_POOL) {
    assert.ok(c.id && c.name && c.desc, `card ${c.id ?? '?'} missing name/desc`);
    ids.add(c.id);
  }
  assert.equal(ids.size, CARD_POOL.length, 'duplicate card id');
});

test('angleDelta wraps into [-π, π] and takes the short way round', () => {
  assert.ok(Math.abs(angleDelta(0, Math.PI / 2) - Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(angleDelta(0, -Math.PI / 2) + Math.PI / 2) < 1e-9);
  // crossing the ±π seam the short way is +0.2 rad, not the long way round (-6.08)
  assert.ok(Math.abs(angleDelta(Math.PI - 0.1, -(Math.PI - 0.1)) - 0.2) < 1e-9);
});

/**
 * Fly a homing bullet from (0,0) at a stationary foe at (8,5), starting `off` radians away from
 * the direct line. Same steering as _simBullets: clamped turn rate scaled by bullet speed, a
 * HOMING_TIME guidance window. Small fixed step so the run never tunnels past the hit radius.
 */
function homesInWindow(speed, off) {
  const tx = 8, tz = 5;
  const H = 1 / 240;
  let x = 0, z = 0;
  let ang = Math.atan2(tx, tz) + off;
  for (let i = 0; i < HOMING_TIME / H; i++) {
    const want = Math.atan2(tx - x, tz - z);
    const d = angleDelta(ang, want);
    const om = HOMING_TURN * (speed / WEAPON.speed); // constant turning radius across bullet cards
    ang += Math.max(-om * H, Math.min(om * H, d));
    x += Math.sin(ang) * speed * H;
    z += Math.cos(ang) * speed * H;
    if (Math.hypot(tx - x, tz - z) < PLAYER_R + WEAPON.radius) return true;
  }
  return false;
}

test('a homing bullet converges from any heading, at base and fastball speed', () => {
  for (const speed of [WEAPON.speed, WEAPON.speed * 2.5]) {
    for (const off of [-Math.PI, -Math.PI / 2, 0, Math.PI / 2, 2.6]) {
      assert.ok(homesInWindow(speed, off), `homes from ${off.toFixed(2)} rad off at speed ${speed}`);
    }
  }
});

test('the old tuning would have missed — the fix is what makes these converge', () => {
  // sanity: with a rate too weak to turn inside ~8u, the same run starts orbiting instead of hitting.
  // (Guards the test itself: if HOMING_TURN ever regresses below this bar, the tests above catch it.)
  const tx = 8, tz = 5;
  const H = 1 / 240;
  const oldRate = 3.2; // the pre-fix value at base speed
  let x = 0, z = 0;
  let ang = Math.atan2(tx, tz) + Math.PI / 2; // perpendicular start — the classic wobble case
  for (let i = 0; i < HOMING_TIME / H; i++) {
    const want = Math.atan2(tx - x, tz - z);
    const d = angleDelta(ang, want);
    ang += Math.max(-oldRate * H, Math.min(oldRate * H, d));
    x += Math.sin(ang) * WEAPON.speed * H;
    z += Math.cos(ang) * WEAPON.speed * H;
  }
  assert.ok(Math.hypot(tx - x, tz - z) > PLAYER_R + WEAPON.radius, 'the old rate must not home cleanly');
});
// Arena authoring lane: levels.js is data, but bad data (a spawn inside a wall, an unreachable
// platform, two slots breathing on each other) only shows up in a live match. These guards fail in
// milliseconds instead — the same dead-card discipline applied to layout.
test('every arena is spawnable and traversable', () => {
  const MAX_JUMP_GAP = 4.5; // apex ~1.8u, airtime ~0.76s at SPEED 8: beyond this a sat is a death trap
  for (const lv of LEVELS) {
    const ground = [{ x: lv.island.x, z: lv.island.z, r: lv.island.r }, ...lv.sats];
    assert.ok(lv.spawns.length >= 8, `${lv.id}: needs at least 8 spawn slots`);
    for (const [sx, sz] of lv.spawns) {
      const onGround = ground.some((g) => Math.hypot(sx - g.x, sz - g.z) <= g.r - 0.5);
      assert.ok(onGround, `${lv.id}: spawn (${sx},${sz}) floats off every platform`);
      for (const p of lv.pillars) {
        const dx = Math.max(Math.abs(sx - p.x) - p.hw, 0);
        const dz = Math.max(Math.abs(sz - p.z) - p.hd, 0);
        assert.ok(Math.hypot(dx, dz) > PLAYER_R + 0.1, `${lv.id}: spawn (${sx},${sz}) overlaps a pillar`);
      }
    }
    // slots stand apart: no two spawns closer than two body radii (spawn overlap = instant shove war)
    for (let i = 0; i < lv.spawns.length; i++) {
      for (let j = i + 1; j < lv.spawns.length; j++) {
        const [ax, az] = lv.spawns[i];
        const [bx, bz] = lv.spawns[j];
        assert.ok(Math.hypot(ax - bx, az - bz) > PLAYER_R * 2, `${lv.id}: slots ${i}/${j} overlap`);
      }
    }
    // satellites are optional but if present must be jump-reachable from the island (or vice versa):
    // every sat's edge gap to the island stays within one jump
    for (const s of lv.sats) {
      const gap = Math.hypot(s.x - lv.island.x, s.z - lv.island.z) - s.r - lv.island.r;
      assert.ok(gap <= MAX_JUMP_GAP, `${lv.id}: satellite edge gap ${gap.toFixed(2)}u exceeds a jump`);
    }
    // pillars stand on solid ground: center inside the island (a box floating past the rim is cover
    // nobody can use). Slight cap/edge overhang is allowed — rim cover is a design choice.
    for (const p of lv.pillars) {
      assert.ok(Math.hypot(p.x - lv.island.x, p.z - lv.island.z) <= lv.island.r,
        `${lv.id}: pillar at (${p.x},${p.z}) floats off the island`);
    }
  }
});

// Art coverage guard: every card must name a real glyph and a real hue — a typo falls back to the
// rune silently, and two cards rendering the identical face is the art-layer version of a dead card.
test('every card has real art coverage', async () => {
  const { ART, HUES, ICONS, cardArt, cardChip } = await import('../games/rounds3d/scripts/card_face.js');
  for (const c of CARD_POOL) {
    const a = ART[c.id];
    assert.ok(a, `card ${c.id} has no art entry`);
    assert.ok(ICONS[a.icon], `card ${c.id} names unknown glyph "${a.icon}"`);
    assert.ok(Object.values(HUES).includes(a.hue), `card ${c.id} names unknown hue "${a.hue}"`);
  }
  // render smoke: faces and chips carry a path and a colour, never an empty box
  const face = cardArt('fastball');
  assert.match(face, /<path d="[^"]+"/);
  assert.match(face, /stroke="#/);
  assert.match(cardChip('runeless-card-name'), /<path/); // unknown ids degrade to the rune, not a hole
});

// Sound discipline guard (author report 2026-12-16: "blooy and harsh", death "crazy loud").
// The table is measured offline with ZzFX.buildSamples — combat sounds are tight pitch-down
// transients, die is the quietest kill sound. What this test pins structurally: every entry stays
// normalized (nothing un-scaled can sneak back in) and no combat sound keeps a long upward slide,
// which is exactly the mechanism that produced the bloom (frequency += slide rises while playing).
test('sound table stays normalized and bloom-free', async () => {
  const { sounds } = await import('../games/rounds3d/game.js');
  const { soundTableProblems } = await import('../games/rounds3d/vendor/features/sounds/index.js');
  // warnAbove 0.6: param0 above that at the game's play volumes (~0.5) is unnormalized territory
  assert.deepEqual(soundTableProblems(sounds, 0.6), []);
  const combat = ['shoot', 'hit', 'die', 'boom', 'block', 'catch', 'reload', 'tick'];
  for (const name of combat) {
    const p = sounds[name];
    // slide (param 8) must never be positive: that is the rising chirp that read as "bloomy"
    assert.ok(!(p[8] > 0), `sounds.${name} has a positive slide (${p[8]}) — rising chirp, the bloom mechanism`);
    // deltaSlide (param 9) likewise
    assert.ok(!(p[9] > 0), `sounds.${name} has a positive deltaSlide (${p[9]}) — accelerating chirp`);
  }
  // die stays deliberately quieter than every loud combat sound (it also plays at a lower call
  // volume; both layers normalize together) — except tick, the deliberate wall-click floor below it
  const loud = combat.filter((n) => n !== 'die' && n !== 'tick');
  assert.ok(sounds.die[0] < Math.min(...loud.map((n) => sounds[n][0])),
    'sounds.die must stay the quietest loud combat sound');
  // and the impact click stays quieter still: ricochets fire it per bounce under autofire
  assert.ok(sounds.tick[0] < sounds.die[0], 'sounds.tick must sit below die — it is per-bounce');
});
