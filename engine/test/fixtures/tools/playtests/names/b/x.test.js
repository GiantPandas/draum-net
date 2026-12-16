import { test } from 'draum/test';

test('Walks right!', async (t) => {
  t.hold('left');
  await t.wait(0.5);
});

// the same name twice in one file: each keeps its own trace file
test('Walks right!', async (t) => {
  t.hold('right');
  await t.wait(0.5);
});
