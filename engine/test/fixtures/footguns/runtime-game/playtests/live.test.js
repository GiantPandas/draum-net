import { test } from 'draum/test';
import * as THREE from 'three';

const live = (t) => t.start('scenes/live.scene.js');

test('gravityScale 0 stops a falling body speeding up, and 1 brings gravity back', async (t) => {
  await live(t);
  await t.wait(1);
  const b = t.find('Faller');
  const v0 = b.linearVelocity.y;
  t.expect(v0).toBeLessThan(-5);
  b.gravityScale = 0;
  await t.ticks(1);
  t.expect(b.linearVelocity.y).toBeCloseTo(v0, 4);
  await t.ticks(10);
  t.expect(b.linearVelocity.y).toBeCloseTo(v0, 4);
  b.gravityScale = 1;
  await t.ticks(1);
  t.expect(b.linearVelocity.y).toBeLessThan(v0 - 0.1);
});

test('lockRotation stops a spinning body turning', async (t) => {
  await live(t);
  await t.wait(1);
  const b = t.find('Spinner');
  const q0 = b.quaternion.clone();
  await t.ticks(1);
  t.expect(b.quaternion.angleTo(q0)).toBeGreaterThan(0.05);
  b.lockRotation = true;
  await t.ticks(1);
  const q1 = b.quaternion.clone();
  await t.ticks(5);
  t.expect(b.quaternion.angleTo(q1)).toBeLessThan(1e-4);
  b.lockRotation = false;
  b.angularVelocity.set(0, 6, 0);
  await t.ticks(1);
  t.expect(b.quaternion.angleTo(q1)).toBeGreaterThan(0.05);
});

// Rapier's contacts stop a small body at 400 m/s at a thin wall with ccd off too, so this reads the physics body
test('ccd turned on and off reaches the physics body within a tick', async (t) => {
  await live(t);
  await t.wait(1);
  const fast = t.find('Fast');
  t.expect(fast._rb.isCcdEnabled()).toBe(false);
  fast.ccd = true;
  await t.ticks(1);
  t.expect(fast._rb.isCcdEnabled()).toBe(true);
  fast.ccd = false;
  await t.ticks(1);
  t.expect(fast._rb.isCcdEnabled()).toBe(false);
});

test('canSleep false wakes a sleeping body and keeps it awake; true lets it sleep again', async (t) => {
  await live(t);
  const b = t.find('Sleeper');
  await t.until(() => b.sleeping, { within: 6 });
  b.canSleep = false;
  await t.ticks(1);
  t.expect(b.sleeping).toBe(false);
  await t.wait(4);
  t.expect(b.sleeping).toBe(false);
  b.canSleep = true;
  await t.until(() => b.sleeping, { within: 6 });
});

test('contactMonitor turned on reports what the body touches and then leaves; off stops the reports', async (t) => {
  await live(t);
  await t.wait(1);
  const w = t.find('Watcher');
  t.expect(w.entered).toEqual([]);
  w.contactMonitor = true;
  await t.ticks(1);
  t.expect(w.entered).toEqual(['Floor']);
  w.position.y = 3;
  await t.ticks(2);
  t.expect(w.exited).toEqual(['Floor']);
  w.contactMonitor = false;
  await t.wait(1.5);
  t.expect(w.position.y).toBeCloseTo(0.5, 1);
  t.expect(w.entered).toEqual(['Floor']);
});

test('a disabled shape drops the box on it, and enabled again it catches the next box', async (t) => {
  await live(t);
  await t.wait(1);
  const hatch = t.find('Hatch');
  const c1 = t.find('Crate1');
  const c2 = t.find('Crate2');
  t.expect(c1.entered).toEqual(['Trapdoor']);
  t.expect(c1.position.y).toBeCloseTo(3.6, 1);
  hatch.disabled = true;
  await t.ticks(2);
  t.expect(c1.linearVelocity.y).toBeLessThan(-0.1);
  t.expect(c1.exited).toEqual(['Trapdoor']);
  await t.until(() => c1.position.y < 2.2, { within: 2 });
  hatch.disabled = false;
  c2.gravityScale = 1;
  await t.wait(2);
  t.expect(c2.position.y).toBeCloseTo(3.6, 1);
  t.expect(c1.position.y).toBeCloseTo(0.5, 1);
});

test('a shape change rebuilds its collider within a tick', async (t) => {
  await live(t);
  await t.wait(1);
  const s = t.find('PadShape');
  const top = () => t.tree.physics.raycast(new THREE.Vector3(-8, 10, 8), new THREE.Vector3(-8, -10, 8))?.point.y;
  t.expect(top()).toBeCloseTo(0.5, 3);
  s.size = [2, 3, 2];
  await t.ticks(1);
  t.expect(top()).toBeCloseTo(1.5, 3);
  s.size[1] = 5;
  await t.ticks(1);
  t.expect(top()).toBeCloseTo(2.5, 3);
  s.position.y = 1;
  await t.ticks(1);
  t.expect(top()).toBeCloseTo(3.5, 3);
  s.shape = 'sphere';
  s.radius = 1;
  await t.ticks(1);
  t.expect(top()).toBeCloseTo(2, 3);
  s.radius = 2;
  await t.ticks(1);
  t.expect(top()).toBeCloseTo(3, 3);
  s.shape = 'capsule';
  s.radius = 0.5;
  s.height = 4;
  await t.ticks(1);
  t.expect(top()).toBeCloseTo(3, 3);
  s.height = 6;
  await t.ticks(1);
  t.expect(top()).toBeCloseTo(4, 3);
  s.disabled = true;
  await t.ticks(1);
  t.expect(top()).toBeCloseTo(0, 3);
});

test('a fit change sizes the shape to the other mesh within a tick', async (t) => {
  await live(t);
  await t.wait(1);
  const s = t.find('PlinthShape');
  const top = () => t.tree.physics.raycast([-12, 10, -8], [-12, -10, -8])?.point.y;
  t.expect(top()).toBeCloseTo(1, 3);
  s.fit = 'high';
  await t.ticks(1);
  t.expect(top()).toBeCloseTo(3, 3);
});

test('an area whose shape is switched off reports the body leaving; a resize reports nothing', async (t) => {
  await live(t);
  await t.wait(1);
  const z = t.find('Zone');
  const s = t.find('ZoneShape');
  t.expect(z.entered).toEqual(['Visitor']);
  s.size = [4, 4, 4];
  await t.ticks(2);
  t.expect(z.entered).toEqual(['Visitor']);
  t.expect(z.exited).toEqual([]);
  s.disabled = true;
  await t.ticks(1);
  t.expect(z.exited).toEqual(['Visitor']);
  t.expect(z.getOverlappingBodies().length).toBe(0);
  s.disabled = false;
  await t.ticks(1);
  t.expect(z.entered).toEqual(['Visitor', 'Visitor']);
  t.expect(z.overlapsBody(t.find('Visitor'))).toBe(true);
});

test('a body whose only shape is switched off still moves: a RigidBody3D falls through the floor, a CharacterBody3D goes by its velocity', async (t) => {
  await live(t);
  await t.wait(1);
  const ghost = t.find('Ghost');
  const strider = t.find('Strider');
  t.expect(ghost.position.y).toBeCloseTo(0.5, 1);
  // its shape was off from the start: it fell from 3 m
  t.expect(t.find('Bare').position.y).toBeLessThan(-1);
  t.expect(strider.isOnFloor()).toBe(true);
  const { x, y } = strider.position;
  t.find('GhostShape').disabled = true;
  t.find('StriderShape').disabled = true;
  await t.ticks(10);
  t.expect(ghost.linearVelocity.y).toBeLessThan(-1);
  t.expect(ghost.position.y).toBeLessThan(0.4);
  t.expect(strider.isOnFloor()).toBe(false);
  t.expect(strider.position.y).toBeLessThan(y - 0.05);
  t.expect(strider.position.x).toBeCloseTo(x + 10 / 60, 3);
});
