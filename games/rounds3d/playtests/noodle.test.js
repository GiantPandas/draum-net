// The noodle avatar gate: the rounds3d player is now the skap asset (assets/noodle.asset.js) — a
// sphere head with a little face and four noodle limbs. This checks the pieces the game leans on:
// every slot builds, the mouth stretches open with the voice level and closes again (the VoIP read),
// the walk/idle clips switch with the actor's speed, cosmetics re-tint and hang a hat on the head
// bone — and saves a close-up so a person can see the noodle in the arena.
import { test } from 'draum/test';
import * as THREE from 'three';

test('the noodle player builds, talks with its mouth, walks and wears its cosmetics', async (t) => {
  await t.wait(0.4); // let the scene settle
  t.click('#testBtn'); // leave the menu for the test range: members claim slots, avatars build
  await t.wait(1.5);

  const p = t.find('P1');
  const av = p?.avatar;
  t.expect(!!av).toBe(true);
  if (p._buildError) t.log('build error:', p._buildError);
  t.expect(av.built).toBe(true);
  t.log(`clip: ${av.current}, bones driven: ${av.driven.length}`);

  // the voice: drive the smoothed level by hand (the loop keeps writing 0 between our frames) and
  // watch the cranium lid hinge open like Pac-Man, then close again
  const pos = new THREE.Vector3().copy(p.position);
  for (let i = 0; i < 12; i++) av.update(0.05, pos, 1);
  const open = av.root.getObjectByName('jaw').rotation.x;
  for (let i = 0; i < 24; i++) av.update(0.05, pos, 0);
  const closed = av.root.getObjectByName('jaw').rotation.x;
  t.log(`mouth: lid open ${open.toFixed(2)} rad → closed ${closed.toFixed(2)} rad`);
  t.expect(open).toBeLessThan(-0.3);
  t.expect(closed).toBeGreaterThan(-0.1);

  // the cycle follows the actor: move it and the walk clip commits; stand still and idle returns
  const walking = new THREE.Vector3().copy(p.position);
  for (let i = 0; i < 30; i++) {
    walking.x += 0.08;
    av.update(0.05, walking, 0);
  }
  t.expect(av.current).toBe('walk');
  for (let i = 0; i < 60; i++) av.update(0.05, walking, 0); // stand still past the hysteresis
  t.expect(av.current).toBe('idle');

  // cosmetics: melon recolours jacket/body/nose, the cap hangs off the head bone and rides it
  av.applyCosmetics({ skin: 'melon', hat: 'cap' });
  t.expect(av.matsByName.get('Nose / tintable').color.getHexString()).toBe('fff1d6');
  // the shared-material fix: every mesh on the body material tints together, not just the last one
  t.expect(av.root.getObjectByName('cranium').material.color.getHexString()).toBe('7cc24b');
  t.expect(av.root.getObjectByName('leg-l-noodle').material.color.getHexString()).toBe('7cc24b');
  t.expect(!!av.hatGroup).toBe(true);
  t.expect(av.hatGroup.parent === av.hatBone).toBe(true);

  // a close-up of the talking noodle, HUD hidden, for a person to look at
  av.applyCosmetics({ skin: 'berry', hat: 'party' });
  for (let i = 0; i < 10; i++) av.update(0.05, pos, 0.9); // hold the mouth open for the shot
  const pp = p.position;
  const yaw = p.rotation.y; // the actor's forward: stand the camera in front of the face
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  window.draum.setCamera({ position: [pp.x + fx * 3.1 + 0.9, pp.y + 1.6, pp.z + fz * 3.1 + 0.9], target: [pp.x, pp.y + 0.85, pp.z], fov: 45 });
  const shot = await t.shot('noodle-player', { hideHud: true });
  if (shot) t.log('noodle shot:', shot);
});