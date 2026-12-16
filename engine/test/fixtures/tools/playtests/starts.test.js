import { test } from 'draum/test';

test('what the game threw in an earlier start fails the test', async (t) => {
  await t.start('scenes/throws.scene.js');
  await t.wait(0.5);
  await t.start();
  await t.wait(0.5);
});
