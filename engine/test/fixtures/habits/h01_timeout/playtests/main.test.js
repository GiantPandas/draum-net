import { test } from 'draum/test';
test('setTimeout lifted the box after 1 s', async (t) => {
  await t.wait(3);
  t.log('y', t.find('Probe').position.y, 'intervalCount', t.find('Probe').intervalCount);
  t.expect(t.find('Probe').position.y).toBe(4);
});
