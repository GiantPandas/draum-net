import { test } from 'draum/test';

test('a click on the cube hits it, and one beside it misses', async (t) => {
  t.click(320, 180);
  await t.ticks(1);
  t.expect(t.find('Probe').hits).toBe(1);
  t.expect(t.find('Probe').details).toBe('md1 c1 ');
  t.click(40, 300);
  await t.ticks(1);
  t.expect(t.find('Probe').misses).toBe(1);
});

test('a mouse move under pointer lock turns the camera', async (t) => {
  // the click asks for the lock, which is on from the next tick
  t.click(320, 180);
  await t.ticks(2);
  t.expect(t.find('Probe').locked).toBe(true);
  t.pointer(420, 180);
  await t.ticks(1);
  t.expect(t.find('Probe').yaw).toBeCloseTo(-0.2, 6);
  t.expect(t.find('Cam').rotation.y).toBeCloseTo(-0.2, 6);
});

test('a click on a HUD button by its selector', async (t) => {
  t.click('#start');
  await t.ticks(1);
  t.expect(t.find('Probe').started).toBe(1);
});

test('a click on a data-action button taps its action, and one on the canvas presses the mouse:left action', async (t) => {
  t.click('[data-action="jump"]');
  await t.ticks(3);
  t.expect(t.find('Probe').jumps).toBe(1);
  t.expect(t.find('Probe').fires).toBe(0);
  // the tap has no key behind it: the game gets no Space
  t.expect(t.find('Probe').keyLog).toBe('');
  t.click(320, 180);
  await t.ticks(1);
  t.expect(t.find('Probe').fires).toBe(1);
});

test('a selector that matches nothing names the ids in the page', async (t) => {
  let message = '';
  try {
    t.click('#nope');
  } catch (e) {
    message = e.message;
  }
  t.expect(message).toBe('t.click("#nope"): no element matches in the page (elements with ids: #start, #label)');
});

test('t.key presses a key the game listens for itself, and a bound key holds its action', async (t) => {
  t.key('KeyD', 0.5);
  await t.wait(1);
  t.expect(t.find('Mover').position.x).toBeCloseTo(1, 6);
  t.expect(t.find('Probe').keyLog).toBe('down KeyD d 0; up KeyD 30; ');
  // the level starts over at the end of the tick the key went down in
  const before = t.find('Probe').readyCount;
  t.key('KeyR');
  await t.ticks(1);
  t.expect(t.find('Probe').readyCount).toBe(before + 1);
});

test('a held action reaches a keydown listener as its key', async (t) => {
  t.hold('right');
  await t.wait(0.5);
  t.release('right');
  await t.ticks(1);
  t.expect(t.find('Probe').keyLog).toBe('down KeyD d 0; up KeyD 30; ');
});

test('the wheel', async (t) => {
  t.pointer(320, 180);
  t.wheel(120);
  await t.ticks(1);
  t.expect(t.find('Probe').wheel).toBe(120);
});
