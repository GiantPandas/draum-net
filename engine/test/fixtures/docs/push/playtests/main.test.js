import { test } from 'draum/test';

test('pushes a crate', async (t) => {
  t.hold('right');
  await t.wait(2);
  t.expect(t.find('Crate').position.x).toBeGreaterThan(3.5);
});

test('the crate stays put without a push', async (t) => {
  await t.wait(2);
  t.expect(t.find('Crate').position.x).toBeCloseTo(2.5, 1);
});
