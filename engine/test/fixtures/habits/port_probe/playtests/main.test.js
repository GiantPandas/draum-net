import { test } from 'draum/test';
test('keydown habit: press left', async (t) => {
  t.press('left');
  await t.wait(0.5);
  t.expect(t.find('Runner').currentLane).toBe(0);
});
