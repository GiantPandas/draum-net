import { test } from 'draum/test';

test('walk to level two then fail', async (t) => {
  await t.start('scenes/walk.scene.js');
  t.hold('right');
  await t.wait(1);
  t.expect(t.tree.currentPath).toBe('scenes/walk.scene.js');
});

test('a shot does not change the game', async (t) => {
  await t.start('scenes/walk.scene.js');
  await t.wait(0.2);
  await t.shot('mid');
  await t.wait(0.3);
  t.log('luck', t.find('Leaver').luck);
});
