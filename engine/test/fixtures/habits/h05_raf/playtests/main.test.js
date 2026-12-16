import { test } from 'draum/test';

test('holding right picks up the first coin', async (t) => {
  t.hold('right');
  await t.until(() => t.find('Player').coins === 1, { within: 3 });
});

test('the player lands on the ground', async (t) => {
  await t.wait(1);
  t.expect(t.find('Player').isOnFloor()).toBe(true);
  t.expect(t.find('Player').position.y).toBeCloseTo(0.8 + 0.02, 1);
});
