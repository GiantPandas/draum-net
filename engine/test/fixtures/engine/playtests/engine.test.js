import { test } from 'draum/test';

test('a rigid body falls and comes to rest on the ground', async (t) => {
  await t.wait(3);
  const ball = t.find('Ball');
  t.expect(ball.position.y).toBeCloseTo(0.5, 1);
  t.expect(ball.linearVelocity.length()).toBeLessThan(0.05);
});

test('an area reports a body entering and leaving', async (t) => {
  t.hold('right');
  const trig = t.find('Trigger');
  await t.until(() => trig.entered === 1, { within: 3 });
  await t.until(() => trig.exited === 1, { within: 3 });
  t.expect(trig.getOverlappingBodies().length).toBe(0);
});

test('a timer fires every waitTime', async (t) => {
  let n = 0;
  t.find('Tick').on('timeout', () => n++);
  await t.wait(2.01);
  t.expect(n).toBe(4);
});

test('instances of a scene get their own copies of vector fields', async (t) => {
  t.expect(t.find('C1').offset.toArray()).toEqual([1, 2, 3]);
  t.expect(t.find('C2').offset.toArray()).toEqual([9, 9, 9]);
  t.expect(t.tree.getNodesInGroup('counters').length).toBe(2);
});

test('queueFree takes a node out at the end of the tick', async (t) => {
  const c = t.find('C1');
  c.queueFree();
  t.expect(t.tree.getNodesInGroup('counters').length).toBe(2);
  await t.ticks(1);
  t.expect(t.tree.getNodesInGroup('counters').length).toBe(1);
  t.expect(c.tree).toBeNull();
});

test('a paused tree stops processing and physics', async (t) => {
  await t.wait(0.5);
  const c = t.find('C1');
  const ball = t.find('Ball');
  const before = [c.ticks, ball.position.y];
  t.tree.paused = true;
  await t.wait(0.5);
  t.expect(c.ticks).toBe(before[0]);
  t.expect(ball.position.y).toBe(before[1]);
  c.processMode = 'always';
  await t.wait(0.5);
  t.expect(c.ticks).toBe(before[0] + 30);
});

test('a raycast hits the ground', async (t) => {
  await t.ticks(1);
  const ray = t.find('Ray');
  t.expect(ray.isColliding()).toBe(true);
  t.expect(ray.getCollider().name).toBe('Ground');
  t.expect(ray.getCollisionPoint().y).toBeCloseTo(0, 2);
});

test('assets load with params, play clips, and a broken one does not stop the game', async (t) => {
  const box = t.find('Box');
  t.expect(box.status).toBe('ok');
  t.expect(box.values.size).toBe(0.8);
  t.expect(box.clips).toEqual(['open']);
  box.play('open');
  await t.until(() => box.finished === 'open', { within: 2 });
  t.expect(t.find('Broken').status).toBe('broken');
});

test('a multimesh keeps its instances in arrays', async (t) => {
  const crowd = t.find('Crowd');
  t.expect(crowd.activeCount()).toBe(50);
  crowd.active[3] = 0;
  t.expect(crowd.activeCount()).toBe(49);
  t.expect(crowd.instance(10).position).toEqual([10, 0, -5]);
});

test('changeScene swaps the scene at the end of the tick', async (t) => {
  t.tree.changeScene('scenes/other.scene.js');
  t.expect(t.tree.current.name).toBe('Main');
  await t.ticks(1);
  t.expect(t.tree.current.name).toBe('Other');
  t.expect(t.tree.find('Walker')).toBeNull();
});

test('the same seed gives the same numbers', async (t) => {
  const a = [t.tree.random.randf(), t.tree.random.randf()];
  await t.start(undefined, { seed: 7 });
  t.expect([t.tree.random.randf(), t.tree.random.randf()]).toEqual(a);
  await t.start(undefined, { seed: 8 });
  t.expect(t.tree.random.randf()).not.toBe(a[0]);
});

test('a failing expectation fails the test', async (t) => {
  t.expect(1).toBe(2);
});
