import { test } from 'draum/test';

test('two starts', async (t) => {
  await t.wait(2);
  await t.start(undefined, { seed: 7 });
  await t.wait(1.5);
  t.expect(t.find('Probe').readies).toBe(2);
});
