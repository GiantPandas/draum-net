// Cosmetics sanitisation + locker economy — the authority half is pure (catalogue-driven), the
// locker takes injected storage, so every rule here is node-testable without a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeCosmetics, catalogueIndex, createLocker, attachCosmetics } from '../packages/features/cosmetics/index.js';

// a rounds3d-shaped catalogue, but generic: ids are data, not imports
const CAT = catalogueIndex({
  skins: { classic: { price: 0 }, melon: { price: 150 }, berry: { price: 200 } },
  hats: { cap: { price: 100 }, halo: { price: 400 } },
  defaults: { skin: 'classic', hat: null },
});

function fakeStorage() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
}

test('sanitize reduces junk to defaults and keeps only known ids', () => {
  assert.deepEqual(sanitizeCosmetics(null, CAT), { skin: 'classic', hat: null });
  assert.deepEqual(sanitizeCosmetics('melon', CAT), { skin: 'classic', hat: null });
  assert.deepEqual(sanitizeCosmetics({ skin: 'melon', hat: 'cap' }, CAT), { skin: 'melon', hat: 'cap' });
  // unknown ids and wrong types fall back silently — a bad claim changes nothing
  assert.deepEqual(sanitizeCosmetics({ skin: 'neon', hat: 42 }, CAT), { skin: 'classic', hat: null });
  // hat null is explicit "no hat", distinct from an invalid hat value
  assert.deepEqual(sanitizeCosmetics({ skin: 'berry', hat: null }, CAT), { skin: 'berry', hat: null });
});

test('the locker economy: earn, buy, equip — and every illegal move is a no-op', () => {
  const locker = createLocker({ storage: fakeStorage(), catalogue: CAT });
  let l = locker.load();
  assert.deepEqual(l, { bucks: 0, owned: { skins: ['classic'], hats: [] }, equipped: { skin: 'classic', hat: null } });

  l = locker.addBucks(l, 250);
  assert.equal(l.bucks, 250);
  l = locker.buy(l, 'hat', 'cap'); // 100
  assert.equal(l.bucks, 150);
  assert.deepEqual(l.owned.hats, ['cap']);
  l = locker.buy(l, 'hat', 'cap'); // already owned: no double charge
  assert.equal(l.bucks, 150);
  l = locker.buy(l, 'skin', 'berry'); // 200 > 150: unaffordable
  assert.equal(l.bucks, 150);
  assert.ok(!l.owned.skins.includes('berry'));

  // equip enforces ownership both ways
  l = locker.equip(l, 'hat', 'cap');
  assert.equal(l.equipped.hat, 'cap');
  assert.equal(locker.equip(l, 'hat', 'halo'), l, 'unowned hat cannot be equipped');
  assert.equal(locker.equip(l, 'skin', 'melon'), l, 'unowned skin cannot be equipped');
  l = locker.equip(l, 'hat', null); // hats can come off
  assert.equal(l.equipped.hat, null);
});

test('the locker survives junk storage and private mode', () => {
  const bad = createLocker({ storage: { getItem: () => '{not json', setItem: () => {} }, catalogue: CAT });
  assert.deepEqual(bad.load(), { bucks: 0, owned: { skins: ['classic'], hats: [] }, equipped: { skin: 'classic', hat: null } });

  // a poisoned blob: unknown ids filtered, negative bucks clamped, garbage equipped defaulted —
  // and an equipped hat that was never owned gets stripped even though the id itself is valid
  const st = fakeStorage();
  st.setItem('draum-net.locker', JSON.stringify({ bucks: -50, owned: { skins: ['melon', 'neon'], hats: ['ghost'] }, equipped: { skin: 'neon', hat: 'cap' } }));
  const l = createLocker({ storage: st, catalogue: CAT }).load();
  assert.equal(l.bucks, 0);
  assert.deepEqual(l.owned.skins, ['melon']);
  assert.deepEqual(l.owned.hats, []);
  assert.deepEqual(l.equipped, { skin: 'classic', hat: null }, 'equipped is re-sanitized AND re-owned on load');

  // a storage that throws on write (private mode): the page-load locker still works
  const throwing = createLocker({ storage: { getItem: () => null, setItem: () => { throw new Error('denied'); } }, catalogue: CAT });
  const l2 = throwing.addBucks(throwing.load(), 10);
  assert.equal(l2.bucks, 10, 'save failures degrade to in-memory, never throw');
});

test('attachCosmetics stamps claims per member and counts rejections', () => {
  const cos = attachCosmetics(null, { catalogue: CAT });
  assert.deepEqual(cos.value('m1'), { skin: 'classic', hat: null }, 'defaults before any claim');
  cos.route('m1', { skin: 'berry', hat: 'cap' });
  assert.deepEqual(cos.value('m1'), { skin: 'berry', hat: 'cap' });
  assert.equal(cos.diag.rejected, 0);
  cos.route('m2', { skin: 'neon', hat: 'ghost' }); // both ids fake: silent defaults + counted rejection
  assert.deepEqual(cos.value('m2'), { skin: 'classic', hat: null });
  assert.equal(cos.diag.rejected, 1);
  assert.equal(cos.diag.claims, 2);
  cos.forget('m2');
  assert.deepEqual(cos.value('m2'), { skin: 'classic', hat: null });
  cos.dispose();
});