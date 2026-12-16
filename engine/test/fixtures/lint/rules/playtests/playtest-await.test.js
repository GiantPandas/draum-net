import { test } from 'draum/test';

test('the player walks right', async (t) => {
  t.hold('right');
  t.wait(1);
  await t.wait(1);
  await t.shot('walked').then(() => t.release('right'));
  await Promise.all([t.wait(1), t.until((tree) => tree.time > 1)]);
  // kept in a variable and awaited later
  const moved = t.until((tree) => tree.time > 2);
  t.release('right');
  await moved;
  // habit-ok: playtest-await
  t.ticks(5);
});
