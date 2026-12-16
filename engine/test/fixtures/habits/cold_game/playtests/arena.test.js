import { test } from 'draum/test';
import { arenaBot } from './bot.js';

test('WASD moves the player on the ground', async (t) => {
  t.hold('right');
  await t.wait(0.8);
  t.release('right');
  t.expect(t.find('Player').position.x).toBeGreaterThan(3);
  t.hold('up');
  await t.wait(0.8);
  t.expect(t.find('Player').position.z).toBeLessThan(-3);
  t.expect(t.find('Player').isOnFloor()).toBe(true);
});

test('shooting right knocks the crate in front toward the east wall', async (t) => {
  const start = t.find('Crate1').position.x;
  t.hold('aim_right');
  await t.until(() => t.find('Crate1').position.x > start + 3, { within: 3 });
  t.log('crate at', t.find('Crate1').position);
});

test('enemies of wave 1 come in from the edges', async (t) => {
  await t.until(() => t.tree.getNodesInGroup('enemy').length >= 2, { within: 3 });
  for (const e of t.tree.getNodesInGroup('enemy')) {
    const p = e.globalPosition;
    t.expect(Math.max(Math.abs(p.x), Math.abs(p.z))).toBeGreaterThan(10);
  }
});

test('standing still gets you killed; the HUD shows it and restart starts over', async (t) => {
  await t.until(() => t.find('Player').hp < 100, { within: 12 });
  t.expect(t.tree.ui.$('#hpfill').style.width).not.toBe('100%');
  await t.until(() => t.find('Arena').over, { within: 20 });
  t.expect(t.find('Player').hp).toBe(0);
  t.expect(t.tree.ui.$('#gameover').style.display).not.toBe('none');
  await t.shot('game-over');
  t.press('restart');
  await t.wait(0.5);
  t.expect(t.find('Arena').over).toBe(false);
  t.expect(t.find('Player').hp).toBe(100);
  t.expect(t.tree.ui.$('#gameover').style.display).toBe('none');
  t.expect(t.tree.getNodesInGroup('enemy').length).toBe(0);
});

test('a kiting bot clears two waves and survives', async (t) => {
  t.drive(arenaBot);
  await t.until(() => t.find('Arena').wave >= 3, { within: 120 });
  const arena = t.find('Arena');
  t.log('reached wave', arena.wave, 'kills', arena.kills, 'hp', t.find('Player').hp);
  t.expect(t.find('Player').dead).toBe(false);
  t.expect(arena.kills).toBeGreaterThanOrEqual(6 + 10);
  t.expect(t.tree.ui.$('#wave').textContent).toBe('3');
  await t.shot('wave-3');
});

test('a keyboard-style bot (8-way aim, on/off keys) clears wave 1', async (t) => {
  t.drive((tree) => {
    const a = arenaBot(tree);
    const out = {};
    for (const k in a) out[k] = a[k] > 0.38;   // like arrow keys: a direction is held or not
    return out;
  });
  await t.until(() => t.find('Arena').wave >= 2, { within: 40 });
  t.expect(t.find('Player').dead).toBe(false);
  t.log('hp after wave 1:', t.find('Player').hp);
});

test('restarting before the first wave leaves no stale callbacks behind', async (t) => {
  await t.wait(0.5);
  t.tree.reloadCurrentScene();
  await t.wait(2);
  t.expect(t.find('Arena').wave).toBe(1);
  t.expect(t.tree.getNodesInGroup('enemy').length + t.find('Arena')._pending).toBeGreaterThan(0);
});
