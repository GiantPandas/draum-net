import { test } from 'draum/test';

test('the arrow keys move the player', async (t) => {
  const arena = t.find('Arena');
  t.key('ArrowRight', 1);
  await t.wait(1.5);
  t.expect(arena.player.position.x).toBeGreaterThan(3.5);
});

test('walking onto a gem collects it', async (t) => {
  const arena = t.find('Arena');
  const gem = arena.gems.children[0].position;
  t.key(gem.x > 0 ? 'ArrowRight' : 'ArrowLeft', Math.abs(gem.x) / arena.speed);
  t.key(gem.z > 0 ? 'ArrowDown' : 'ArrowUp', Math.abs(gem.z) / arena.speed);
  await t.until(() => arena.score >= 1, { within: 5 });
  t.expect(t.tree.ui.$('#score').textContent).toBe(String(arena.score));
});

test('the countdown runs on game time', async (t) => {
  const arena = t.find('Arena');
  const at = await t.until(() => arena.timeLeft === 17);
  t.expect(at).toBeCloseTo(3, 1);
});

test('the crate is in the scene before the first tick', async (t) => {
  t.expect(t.tick).toBe(0);
  t.expect(t.find('Arena').crate).not.toBeNull();
});

test('Again starts over', async (t) => {
  await t.wait(2.5);
  t.click('#again');
  await t.wait(0.1);
  const arena = t.find('Arena');
  t.expect(arena.timeLeft).toBe(20);
  t.expect(t.tree.ui.$('#time').textContent).toBe('20');
});
