import { test } from 'draum/test';
import { Input } from 'draum';
import * as THREE from 'three';

const SCENE = 'scenes/character.scene.js';

/** Steps n ticks; returns the largest change of f() from its value at the start and the ticks `p` was off the floor. */
async function track(t, n, p, f) {
  const start = f();
  let worst = 0;
  let air = 0;
  for (let i = 0; i < n; i++) {
    await t.ticks(1);
    worst = Math.max(worst, Math.abs(f() - start));
    if (!p.isOnFloor()) air++;
  }
  return { worst, air };
}

async function rides(t, liftName, riderName) {
  await t.start(SCENE);
  const lift = t.find(liftName);
  const p = t.find(riderName);
  await t.until(() => p.isOnFloor(), { within: 1 });
  const { worst, air } = await track(t, 150, p, () => p.position.x - lift.position.x);
  t.expect(air).toBe(0);
  t.expect(worst).toBeLessThan(0.005);
  t.expect(lift.position.x).toBeGreaterThan(3);
  t.expect(p.getFloorCollider()).toBe(lift);
}

test('a capsule on a lift moving along X rides it every tick', (t) => rides(t, 'LiftA', 'CapsuleRider'));

test('a cylinder on a lift moving along X rides it every tick', (t) => rides(t, 'LiftB', 'CylinderRider'));

test('a rider on an elevator stays on it going up and coming down', async (t) => {
  await t.start(SCENE);
  const lift = t.find('Elevator');
  const p = t.find('ElevatorRider');
  await t.until(() => p.isOnFloor(), { within: 1 });
  const { worst, air } = await track(t, 240, p, () => p.position.y - lift.position.y);
  t.expect(air).toBe(0);
  t.expect(worst).toBeLessThan(0.01);
});

test('a rider on a turntable turns with it', async (t) => {
  await t.start(SCENE);
  const table = t.find('Turntable');
  const p = t.find('TurntableRider');
  await t.until(() => p.isOnFloor(), { within: 1 });
  const local = () => {
    table.updateWorldMatrix(true, false);
    return table.worldToLocal(p.globalPosition.clone());
  };
  const a = local();
  const { air } = await track(t, 90, p, () => 0);
  const b = local();
  t.expect(air).toBe(0);
  t.expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThan(0.01);
  t.expect(table.rotation.y).toBeGreaterThan(1.5);
});

test('the platform velocity is the speed of what the body stands on', async (t) => {
  await t.start(SCENE);
  const lift = t.find('LiftA');
  const p = t.find('CapsuleRider');
  await t.until(() => p.isOnFloor(), { within: 1 });
  await t.wait(0.8);
  const x0 = lift.position.x;
  await t.ticks(1);
  const v = (lift.position.x - x0) / t.tree.dt;
  t.expect(v).toBeGreaterThan(1);
  t.expect(p.getPlatformVelocity().x).toBeCloseTo(v, 2);
  const f = t.find('Faller');
  await t.until(() => f.isOnFloor(), { within: 1 });
  t.expect(f.getFloorCollider().name).toBe('Floor');
  t.expect(f.getPlatformVelocity().length()).toBe(0);
});

test('jumping off a rising elevator keeps its velocity, unless platformOnLeave is doNothing', async (t) => {
  for (const leave of ['addVelocity', 'doNothing']) {
    await t.start(SCENE);
    const lift = t.find('Elevator');
    const p = t.find('ElevatorRider');
    p.platformOnLeave = leave;
    await t.wait(1);
    t.expect(p.isOnFloor()).toBe(true);
    const up = p.getPlatformVelocity().y;
    t.expect(up).toBeGreaterThan(2);
    const gap = p.position.y - lift.position.y;
    p.jump = 4;
    await t.ticks(1);
    t.expect(p.isOnFloor()).toBe(false);
    t.expect(p.getFloorCollider()).toBeNull();
    t.expect(p.velocity.y).toBeCloseTo(leave === 'addVelocity' ? 4 + up : 4, 2);
    // the step of the leaving tick still moves it with the elevator, so it is a whole jump step above it
    t.expect(p.position.y - lift.position.y).toBeCloseTo(gap + 4 * t.tree.dt, 4);
    t.expect(p.getPlatformVelocity().length()).toBe(0);
  }
});

test('an unknown platformOnLeave is an error that names the choices', async (t) => {
  await t.start(SCENE);
  const p = t.find('ElevatorRider');
  await t.ticks(1);
  p.platformOnLeave = 'add_velocity';
  let message = '';
  try {
    p.moveAndSlide();
  } catch (e) {
    message = e.message;
  }
  p.platformOnLeave = 'addVelocity';
  t.expect(message).toContain('"add_velocity"');
  t.expect(message).toContain('"addUpwardVelocity"');
});

test('a rider that stops calling moveAndSlide is no longer carried', async (t) => {
  await t.start(SCENE);
  const p = t.find('TurntableRider');
  await t.until(() => p.isOnFloor(), { within: 1 });
  await t.wait(0.5);
  p.physicsProcess = () => {};
  const at = p.position.clone();
  await t.wait(1);
  t.expect(p.position.distanceTo(at)).toBeLessThan(1e-6);
});

test('a character standing on a walking character rides it', async (t) => {
  await t.start(SCENE);
  const cart = t.find('Cart');
  const p = t.find('CartRider');
  await t.until(() => p.isOnFloor() && cart.isOnFloor(), { within: 1 });
  cart.dir = 0.5;
  const { worst, air } = await track(t, 60, p, () => p.position.x - cart.position.x);
  t.expect(cart.position.x).toBeCloseTo(-8, 1);
  t.expect(air).toBe(0);
  t.expect(worst).toBeLessThan(0.005);
  t.expect(p.getFloorCollider()).toBe(cart);
  t.expect(p.getPlatformVelocity().x).toBeCloseTo(2, 2);
});

test('a crate on a slow lift rides it by friction', async (t) => {
  await t.start(SCENE);
  const lift = t.find('LiftC');
  const crate = t.find('Crate');
  await t.wait(0.5);
  const offset = crate.position.x - lift.position.x;
  await t.wait(3);
  t.expect(lift.position.x).toBeGreaterThan(2);
  t.expect(crate.position.x - lift.position.x).toBeCloseTo(offset, 1);
  t.expect(crate.position.y).toBeCloseTo(2.55, 1);
});

test('a body in the air with no velocity falls and lands', async (t) => {
  await t.start(SCENE);
  const b = t.find('Faller');
  await t.ticks(2);
  t.expect(b.isOnFloor()).toBe(false);
  await t.until(() => b.isOnFloor(), { within: 1 });
  t.expect(b.position.y).toBeCloseTo(0.92, 2);
  await t.wait(0.3);
  t.expect(b.isOnFloor()).toBe(true);
  t.expect(b.getSlideCollisionCount()).toBe(1);
  t.expect(b.position.y).toBeCloseTo(0.92, 2);
});

test('after a teleport isOnFloor is false until it lands', async (t) => {
  await t.start(SCENE);
  const b = t.find('Faller');
  await t.until(() => b.isOnFloor(), { within: 1 });
  await t.wait(0.3);
  b.position.y += 1;
  await t.ticks(1);
  t.expect(b.isOnFloor()).toBe(false);
  await t.until(() => b.isOnFloor(), { within: 1 });
  t.expect(b.position.y).toBeCloseTo(0.92, 2);
});

test('a capsule hooked on a ledge corner with right held slides off or steps up within a second', async (t) => {
  await t.start(SCENE);
  const b = t.find('Hooked');
  t.hold('right');
  await t.wait(1);
  const feet = b.position.y - 0.9;
  t.expect(b.isOnFloor()).toBe(true);
  t.expect(b.getFloorNormal().y).toBeCloseTo(1, 2);
  t.expect(Math.min(Math.abs(feet - 1.6), Math.abs(feet))).toBeLessThan(0.05);
});

test('a capsule dropped near a ledge corner never stays hanging on it', async (t) => {
  const stuck = [];
  for (const stepHeight of [0, 0.5]) {
    for (const x of [-0.62, -0.53, -0.44]) {
      for (const feet of [1.25, 1.35, 1.5]) {
        await t.start(SCENE);
        const b = t.find('Hooked');
        b.stepHeight = stepHeight;
        b.position.set(x, feet + 0.9, 27);
        t.hold('right');
        await t.wait(1);
        const f = b.position.y - 0.9;
        if (!b.isOnFloor() || Math.min(Math.abs(f - 1.6), Math.abs(f)) > 0.05) stuck.push(`step ${stepHeight} from (${x}, ${feet}): feet at ${f.toFixed(2)}`);
      }
    }
  }
  t.expect(stuck).toEqual([]);
});

test('stepHeight set at runtime takes effect', async (t) => {
  await t.start(SCENE);
  const b = t.find('Climber');
  b.dir = 1;
  await t.wait(1);
  t.expect(b.position.x).toBeLessThan(0.7);
  b.stepHeight = 0.4;
  await t.until(() => b.position.y > 1.15, { within: 1 });
  t.expect(b.position.x).toBeGreaterThan(0.6);
});

test('stepHeight still applies after the body leaves the tree and comes back', async (t) => {
  await t.start(SCENE);
  const b = t.find('Climber');
  b.stepHeight = 0.4;
  await t.ticks(2);
  const parent = b.parent;
  parent.removeChild(b);
  parent.addChild(b);
  b.dir = 1;
  await t.until(() => b.position.y > 1.15, { within: 1 });
  t.expect(b.position.x).toBeGreaterThan(0.6);
});

test('capsules climb stairs with stepHeight 0.3', async (t) => {
  await t.start(SCENE);
  // 0.3 m treads, 0.2 m rises, radius 0.4; then 0.28 m treads, 0.18 m rises, radius 0.3: feet on the 5th step's top
  for (const [name, top] of [['StairClimber', 1], ['SmallStairClimber', 0.9]]) {
    const b = t.find(name);
    b.dir = 1;
    await t.until(() => b.position.y - 0.9 > top - 0.01, { within: 2 });
    t.expect(b.isOnFloor()).toBe(true);
  }
});

test('pushing into the wall of a one-piece level keeps the floor every tick', async (t) => {
  await t.start(SCENE);
  const b = t.find('WallPusher');
  await t.until(() => b.isOnFloor(), { within: 1 });
  b.dir = 1;
  let air = 0;
  for (let i = 0; i < 90; i++) {
    await t.ticks(1);
    if (!b.isOnFloor()) air++;
  }
  t.expect(b.isOnWall()).toBe(true);
  b.dir = 0;
  for (let i = 0; i < 30; i++) {
    await t.ticks(1);
    if (!b.isOnFloor()) air++;
  }
  t.expect(air).toBe(0);
  t.expect(b.getFloorCollider().name).toBe('Level');
});

test('script fields named like engine state leave the engine alone', async (t) => {
  await t.start(SCENE);
  const door = t.find('Door');
  const busy = t.find('Busy');
  const crate = t.find('Thruster');
  await t.wait(1);
  // the door's body went where its script moved it
  t.expect(door.position.y).toBeGreaterThan(2.9);
  const hit = t.tree.physics.raycast(new THREE.Vector3(-10, 2.5, 59), new THREE.Vector3(-10, 2.5, 63));
  t.expect(hit && hit.node.name).toBe('Door');
  t.expect(busy.steps).toBe(60);
  t.expect(busy.isOnFloor()).toBe(true);
  t.expect(crate.position.x).toBeGreaterThan(-15.5);
});

test('Input.getAxis and Input.getActionStrength give analog strengths', async (t) => {
  await t.start(SCENE);
  t.find('Hooked').position.set(-5, 0.92, 27); // on open floor
  t.hold('right', 0.3);
  t.hold('left', 0.1);
  await t.ticks(1);
  t.expect(Input.getActionStrength('right')).toBe(0.3);
  t.expect(Input.isActionPressed('right')).toBe(false);
  t.expect(Input.getAxis('left', 'right')).toBeCloseTo(0.2, 6);
  const b = t.find('Hooked');
  const x = b.position.x;
  await t.wait(0.5);
  t.expect(b.velocity.x).toBeCloseTo(0.2 * b.speed, 6);
  t.expect(b.position.x).toBeGreaterThan(x);
});

test('the same start gives the same motion', async (t) => {
  const run = async () => {
    await t.start(SCENE);
    t.hold('right');
    t.find('Climber').dir = 1;
    t.find('Climber').stepHeight = 0.4;
    t.find('Cart').dir = 0.5;
    t.find('StairClimber').dir = 1;
    await t.wait(3);
    return ['CapsuleRider', 'ElevatorRider', 'TurntableRider', 'Hooked', 'Climber', 'Crate', 'CartRider', 'StairClimber', 'Thruster'].map((n) => t.find(n).position.toArray());
  };
  const a = await run();
  const b = await run();
  t.expect(JSON.stringify(b)).toBe(JSON.stringify(a));
});
