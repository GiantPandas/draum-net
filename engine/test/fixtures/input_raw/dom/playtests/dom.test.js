import { test } from 'draum/test';

test('a drag the canvas captured goes on over the HUD panel and ends where it is released', async (t) => {
  t.pointer(100, 180, { down: true });
  await t.ticks(1);
  // over the panel: the canvas has the pointer captured
  t.pointer(450, 180);
  await t.ticks(1);
  t.pointer(550, 180, { down: false });
  await t.ticks(1);
  // a move with no button: the drag is over
  t.pointer(300, 180);
  await t.ticks(1);
  const d = t.find('Dom');
  t.expect(d.captures).toBe(1);
  t.expect(d.dragging).toBe(false);
  t.expect(d.yaw).toBe(450);
});

test('a press of the mouse:left action clicks where the pointer is', async (t) => {
  t.press('fire');
  await t.ticks(8);
  t.expect(t.find('Dom').canvasClicks).toBe(1);
  t.expect(t.find('Dom').clickTargets).toBe('CANVAS ');
});

test('a click on an element that is not shown', async (t) => {
  let message = '';
  try {
    t.click('.again');
  } catch (e) {
    message = e.message;
  }
  t.expect(message).toBe('t.click(".again"): ".again" matches an element that is not shown (0×0)');
});
