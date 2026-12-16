import { test } from 'draum/test';

test('collecting a coin counts up in the HUD', async (t) => {
  t.expect(t.tree.ui.$('#coins').textContent).toBe('0');
  t.expect(Number(t.tree.ui.$('#total').textContent)).toBe(t.tree.getNodesInGroup('coin').length);
  const before = t.tree.getNodesInGroup('coin').length;
  t.hold('right');                                                // the first coin floats over the start, at x 3
  await t.until(() => t.find('Level').coins === 1, { within: 2 });
  t.expect(t.tree.ui.$('#coins').textContent).toBe('1');
  t.expect(t.tree.getNodesInGroup('coin').length).toBe(before - 1);
  await t.until(() => t.find('Level').coins === 3, { within: 2 });
  t.expect(t.tree.ui.$('#coins').textContent).toBe('3');
});

test('the clock in the HUD counts up', async (t) => {
  await t.wait(2);
  t.expect(Number(t.tree.ui.$('#time').textContent)).toBeCloseTo(2, 0);
});
