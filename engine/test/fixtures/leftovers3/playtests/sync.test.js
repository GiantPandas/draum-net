import { test } from 'draum/test';

test('key, click, pointer and wheel need no await', async (t) => {
  t.key('KeyR');
  t.click('#start');
  t.pointer(10, 10);
  t.wheel(5);
  await t.wait(0.1);
  t.expect(t.tick).toBe(6);
});
