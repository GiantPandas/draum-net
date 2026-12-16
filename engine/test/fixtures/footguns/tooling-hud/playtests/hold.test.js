import { test } from 'draum/test';

// The thrust button is 100×60 px at the bottom right of the 640×360 view: its centre is (570, 310).
test('a data-action button held for 1 s holds its action for 60 ticks', async (t) => {
  t.pointer(570, 310, { down: true });
  await t.wait(1);
  t.pointer(570, 310, { down: false });
  await t.ticks(2);
  const p = t.find('Probe');
  t.expect(p.thrustTicks).toBe(60);
  t.expect(p.thrustPresses).toBe(1);
  t.expect(p.thrustReleases).toBe(1);
});

test('a click on a data-action button with no hold presses it for one tick', async (t) => {
  await t.click('#thrust');
  await t.ticks(3);
  const p = t.find('Probe');
  t.expect(p.thrustTicks).toBe(1);
  t.expect(p.thrustPresses).toBe(1);
});

test('a second button pressed and released while the first holds a data-action button leaves it held', async (t) => {
  t.pointer(570, 310, { down: true });
  await t.wait(0.5);
  t.pointer(570, 310, { down: true, button: 2 });
  await t.ticks(1);
  t.pointer(570, 310, { down: false, button: 2 });
  await t.wait(0.5);
  t.pointer(570, 310, { down: false });
  await t.ticks(2);
  t.expect(t.find('Probe').thrustTicks).toBe(61);
});

test('a data-action button whose pointerdown the game cancels presses nothing, as live', async (t) => {
  t.pointer(70, 310, { down: true });
  await t.wait(0.5);
  t.pointer(70, 310, { down: false });
  await t.ticks(2);
  t.expect(t.find('Probe').brakeTicks).toBe(0);
});

test('a press with the back button on a data-action button ends when it comes up, and a later click is a tap', async (t) => {
  t.pointer(570, 310, { down: true, button: 3 });
  await t.ticks(1);
  t.pointer(570, 310, { down: false, button: 3 });
  await t.wait(0.5);
  const p = t.find('Probe');
  t.expect(p.thrustTicks).toBe(1);
  t.expect(p.thrustReleases).toBe(1);
  await t.click('#thrust');
  await t.ticks(3);
  t.expect(p.thrustTicks).toBe(2);
  t.expect(p.thrustPresses).toBe(2);
  t.expect(p.thrustReleases).toBe(2);
});
