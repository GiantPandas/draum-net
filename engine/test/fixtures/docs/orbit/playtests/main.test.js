import { test } from 'draum/test';

test('a drag turns the camera around the box', async (t) => {
  const view = t.find('View');
  t.pointer(640, 360, { down: true });
  await t.ticks(2);
  t.pointer(840, 360);
  await t.ticks(2);
  t.pointer(840, 360, { down: false });
  await t.ticks(2);
  t.expect(Math.abs(view.cam.position.x)).toBeGreaterThan(0.5);
});

test('the wheel moves the camera away', async (t) => {
  const view = t.find('View');
  const before = view.cam.position.length();
  t.wheel(300);
  await t.ticks(3);
  t.expect(view.cam.position.length()).toBeGreaterThan(before);
});
