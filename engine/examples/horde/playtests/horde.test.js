import { test } from 'draum/test';

const MAIN = 'scenes/arena.scene.js';

/** Distance from the player to the nearest active enemy, in the ground plane. */
function nearestEnemy(t) {
  const p = t.find('Player').position;
  const h = t.find('Horde');
  let best = Infinity;
  for (let i = 0; i < h.count; i++) {
    if (!h.active[i]) continue;
    best = Math.min(best, Math.hypot(h.positions[i * 3] - p.x, h.positions[i * 3 + 2] - p.z));
  }
  return best;
}

test('with no input the horde closes in, drains health, and the run ends with died', async (t) => {
  const start = nearestEnemy(t);
  t.expect(start).toBeGreaterThan(15);
  await t.until(() => nearestEnemy(t) < 1.2, { within: 12 });
  await t.until(() => t.find('Player').health < 95, { within: 4 });
  t.expect(t.tree.ui.$('#hp').textContent).not.toBe('100');
  await t.wait(60);
  t.expect(t.tree.ended && t.tree.ended.result).toBe('died');
  t.expect(t.find('Player').health).toBe(0);
});

test('bolts kill enemies: the kill count rises within a few seconds', async (t) => {
  await t.until(() => t.find('Player').kills >= 5, { within: 4 });
  t.expect(Number(t.tree.ui.$('#kills').textContent)).toBe(t.find('Player').kills);
  const h = t.find('Horde');
  t.expect(h.activeCount()).toBeLessThan(h.count); // the killed ones are hidden until they respawn
});

test('the horde has 2000 instances and stays inside the arena for 10 s', async (t) => {
  const h = t.find('Horde');
  t.expect(h.count).toBe(2000);
  let worst = 0;
  for (let s = 0; s < 10; s++) {
    await t.wait(1);
    for (let i = 0; i < h.count; i++) {
      if (!h.active[i]) continue;
      worst = Math.max(worst, Math.abs(h.positions[i * 3]), Math.abs(h.positions[i * 3 + 2]));
    }
  }
  t.expect(t.tree.ended).toBeNull();
  t.expect(worst).toBeLessThanOrEqual(40); // the walls' inner faces
  t.expect(h.activeCount()).toBeGreaterThan(1900); // killed ones come back, so the horde stays big
});

test('the same seed gives the same kill count at 10 s across two starts', async (t) => {
  const sample = async () => {
    t.hold('left');
    await t.wait(10);
    const h = t.find('Horde');
    let sum = 0;
    for (let i = 0; i < h.count * 3; i++) sum += h.positions[i] * ((i % 7) + 1);
    return { kills: t.find('Player').kills, health: t.find('Player').health, sum };
  };
  const a = await sample();
  await t.start(MAIN, { seed: 7 });
  const b = await sample();
  t.expect(a.kills).toBeGreaterThan(0);
  t.expect(b.kills).toBe(a.kills);
  t.expect(b.health).toBe(a.health);
  t.expect(b.sum).toBe(a.sum);
});
