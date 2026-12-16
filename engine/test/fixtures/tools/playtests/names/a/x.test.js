import { test } from 'draum/test';

test('walks right', async (t) => {
  t.hold('right');
  await t.wait(0.5);
  t.expect(t.find('Walker').position.x).toBeLessThan(0);
});

test('jump!', async (t) => {
  t.hold('left');
  await t.wait(0.2);
});

test('Jump?', async (t) => {
  t.hold('right');
  await t.wait(0.2);
});
