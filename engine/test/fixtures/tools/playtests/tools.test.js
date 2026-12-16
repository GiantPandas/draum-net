import { test } from 'draum/test';

test('logs show under the test', async (t) => {
  t.log('walker at', t.find('Walker').position);
  console.log('from the console', 7);
  t.hold('right');
  await t.wait(0.5);
  console.warn('a warning');
  t.log('the walker is', t.find('Walker'));
});

test('a walker that never turns back does not come home', async (t) => {
  t.hold('right');
  await t.until(() => t.find('Walker').position.x < -5, { within: 1 });
});

test('two starts add up', async (t) => {
  await t.wait(1);
  await t.start();
  await t.wait(0.5);
  t.expect(t.time).toBeCloseTo(0.5, 2);
  t.expect(t.totalTime).toBeCloseTo(1.5, 2);
});
