import { test } from 'draum/test';

test('a hook and a setTimeout callback throw', async (t) => {
  await t.start('scenes/throws.scene.js');
  await t.wait(0.5);
});
