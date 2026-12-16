import { test } from 'draum/test';

test('an async process that throws after an await fails the test', async (t) => {
  await t.wait(0.4);
});
