import { test } from 'draum/test';
test('first test: fresh game has score 10', async (t) => {
  await t.wait(0.1);
  t.expect(t.find('Probe').scoreSeen).toBe(10);
});
test('second test: fresh game has score 10 too', async (t) => {
  await t.wait(0.1);
  t.expect(t.find('Probe').scoreSeen).toBe(10);
});
