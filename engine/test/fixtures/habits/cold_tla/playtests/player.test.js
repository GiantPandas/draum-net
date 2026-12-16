import { test } from 'draum/test';

test('the knight walks when running, idles when standing, and faces the way he runs', async (t) => {
  const p = t.find('Player');
  const model = t.find('Player').$('Model');
  await t.wait(0.5);
  t.expect(model.current).toBe('idle');
  t.hold('right');
  await t.wait(0.5);
  t.expect(model.current).toBe('walk');
  t.expect(model.rotation.y).toBeCloseTo(Math.PI / 2, 1);
  t.release('right');
  t.hold('left');
  await t.wait(0.5);
  t.expect(model.rotation.y).toBeCloseTo(-Math.PI / 2, 1);
  t.expect(p.velocity.x).toBeLessThan(0);
  t.release('left');
  await t.wait(0.6);
  t.expect(model.current).toBe('idle');
});

test('a held jump goes higher than a tap', async (t) => {
  const p = t.find('Player');
  await t.wait(0.3);
  t.press('jump', 0.6);
  let high = 0;
  await t.until(() => { high = Math.max(high, p.position.y); return p.velocity.y < 0; }, { within: 1 });
  await t.until(() => p.isOnFloor(), { within: 2 });
  t.press('jump', 0.05);
  let low = 0;
  await t.until(() => { low = Math.max(low, p.position.y); return p.velocity.y < 0; }, { within: 1 });
  t.expect(high - 0.92).toBeGreaterThan(2.2);
  t.expect(low).toBeLessThan(high - 0.5);
});

test('the lift carries the knight standing on it', async (t) => {
  const p = t.find('Player');
  const lift = t.find('Lift');
  await t.wait(0.1);
  p.position.set(lift.position.x, 1.2, 0);                       // drop him onto the lift as it starts to move
  await t.wait(0.4);                                             // let him land
  const offset = p.position.x - lift.position.x;
  await t.wait(1.2);
  t.expect(p.isOnFloor()).toBe(true);
  t.expect(p.position.x - lift.position.x).toBeCloseTo(offset, 2);
  t.expect(lift.position.x).toBeGreaterThan(39);
});
