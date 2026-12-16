import { test } from 'draum/test';

test('reloadCurrentScene, changeScene and t.start() keep module state', async (t) => {
  t.expect(t.find('Counter').seen).toBe(1);
  t.tree.reloadCurrentScene();
  await t.ticks(1);
  t.expect(t.find('Counter').seen).toBe(2);
  t.tree.changeScene('scenes/main.scene.js');
  await t.ticks(1);
  t.expect(t.find('Counter').seen).toBe(3);
  await t.start();
  t.expect(t.find('Counter').seen).toBe(4);
});

test('the next test starts on a fresh page', async (t) => {
  t.expect(t.find('Counter').seen).toBe(1);
});
