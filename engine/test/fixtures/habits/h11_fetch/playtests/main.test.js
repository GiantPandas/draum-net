import { test } from 'draum/test';
test('level data is applied within 1 s', async (t) => {
  await t.wait(1);
  t.log('loaded', t.find('Probe').loaded, 'at tick', t.find('Probe').loadedAtTick, 'pos', t.find('Probe').position);
  t.expect(t.find('Probe').loaded).toBe(true);
});
test('until loaded', async (t) => {
  await t.until(() => t.find('Probe').loaded, { within: 2 });
  t.log('loaded at tick', t.find('Probe').loadedAtTick);
});
