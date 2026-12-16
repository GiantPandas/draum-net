import { test } from 'draum/test';
test('holding right moves the box (DOM keydown)', async (t) => {
  t.hold('right');
  await t.wait(1);
  t.expect(t.find('Probe').position.x).toBeGreaterThan(1);
});
