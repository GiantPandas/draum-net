import { test } from 'draum/test';
import { node, MeshInstance3D } from 'draum';
import * as THREE from 'three';
import { Clash, Unmapped } from '../scripts/looks.js';

const SHAPES = 'scenes/shapes.scene.js';
const STRIPED = 'scenes/striped.scene.js';
const hex = (m) => `#${m.color.getHexString()}`;
const error = (f) => {
  try {
    f();
  } catch (e) {
    return e.message;
  }
  return 'no error';
};

test('literal meshes and materials draw every shape, and equal literals share one', async (t) => {
  await t.start(SHAPES);
  t.expect(['FloorMesh', 'Box', 'Sphere', 'Cylinder', 'Capsule', 'Cone', 'Torus'].map((n) => t.find(n).object.geometry.name)).toEqual(['plane', 'box', 'sphere', 'cylinder', 'capsule', 'cone', 'torus']);
  t.expect(t.find('Twin1').material === t.find('Twin2').material).toBe(true);
  t.expect(t.find('Twin1').mesh === t.find('Twin2').mesh).toBe(true);
  t.expect(t.find('Glass').material.transparent).toBe(true);
  // the map loaded with the game, before the first tick
  t.expect(t.find('FloorMesh').material.map.image.width).toBe(64);
  t.expect(t.find('Spinner').object.geometry.name).toBe('torus');
  // a box collider fitted to a literal plane
  await t.ticks(1);
  const hit = t.tree.physics.raycast(new THREE.Vector3(3, 2, 1), new THREE.Vector3(3, -2, 1));
  t.expect(hit && hit.node.name).toBe('Floor');
  t.expect(hit.point.y).toBeCloseTo(0, 2);
  const w = t.find('Walkers');
  for (let i = 0; i < w.count; i++) {
    w.positions[i * 3] = i * 1;
    w.play(i, 'wave', i * 0.4);
  }
  await t.shot('shapes');
  t.expect(t.tree.scene.environmentIntensity).toBe(0.3);
});

test('assigning mesh, material and shadows after ready redraws the node', async (t) => {
  await t.start(SHAPES);
  const box = t.find('Box');
  box.material = { color: '#00ff00' };
  t.expect(hex(box.object.material)).toBe('#00ff00');
  box.mesh = { shape: 'sphere', radius: 0.5 };
  t.expect(box.object.geometry.name).toBe('sphere');
  box.shadows = false;
  t.expect(box.object.castShadow).toBe(false);
  t.expect(box.object.receiveShadow).toBe(false);
  // a material of its own: a clone, so the twin that shared it keeps its colour
  const a = t.find('Twin1');
  const b = t.find('Twin2');
  a.material = a.material.clone();
  a.material.color.set('#ff0000');
  t.expect(a.object.material === a.material).toBe(true);
  t.expect(hex(a.object.material)).toBe('#ff0000');
  t.expect(hex(b.object.material)).toBe('#e8e8e8');
  // a three.js material works the same way
  const own = new THREE.MeshStandardMaterial({ color: '#0000ff' });
  b.material = own;
  t.expect(b.object.material === own).toBe(true);
  // a script class that declares mesh and material as fields
  const s = t.find('Spinner');
  s.material = { color: '#123456' };
  t.expect(hex(s.object.material)).toBe('#123456');
  // they list as the node's own keys, like the fields of other nodes
  t.expect(Object.keys(box)).toContain('mesh');
  t.expect(Object.keys(box)).toContain('material');
  t.expect(Object.keys(box)).toContain('shadows');
});

test('a mesh or material literal that is wrong says what is allowed', async (t) => {
  t.expect(error(() => node(MeshInstance3D, { mesh: { shape: 'cube' } }))).toContain('MeshInstance3D.mesh: unknown shape "cube" (box, sphere, plane, cylinder, capsule, cone, torus)');
  t.expect(error(() => node(MeshInstance3D, { mesh: { shape: 'box' }, material: { colour: 'red' } }))).toContain('MeshInstance3D.material has no "colour" (it takes color, roughness');
  await t.start(SHAPES);
  const bad = error(() => (t.find('Box').material = { roughness: 3 }));
  t.expect(bad).toContain('scenes/shapes.scene.js:14'); // where the node was written
  t.expect(bad).toContain('MeshInstance3D.material.roughness must be a number from 0 to 1, got 3');
  t.expect(error(() => (t.find('Box').mesh = null))).toContain('MeshInstance3D.mesh cannot be null once it is in the tree');
  t.expect(error(() => (t.find('Box').mesh = 'box'))).toContain('MeshInstance3D.mesh must be { shape: \'box\', size: [1, 1, 1] }');
});

test('lights cast shadows as their shadows prop says, also after it changes', async (t) => {
  await t.start(SHAPES);
  const sun = t.find('Sun');
  t.tree.prepareRender();
  t.expect(sun.light.castShadow).toBe(true);
  t.expect(t.find('Lamp').light.castShadow).toBe(false);
  sun.shadows = false;
  t.find('Lamp').shadows = true;
  t.tree.prepareRender();
  t.expect(sun.light.castShadow).toBe(false);
  t.expect(t.find('Lamp').light.castShadow).toBe(true);
});

test('the environment follows changes to its intensity, exposure and ambient light', async (t) => {
  await t.start(SHAPES);
  const env = t.find('Env');
  env.environmentIntensity = 0.8;
  env.exposure = 0.6;
  env.ambientEnergy = 1.5;
  t.tree.prepareRender();
  t.expect(t.tree.scene.userData.environmentIntensity).toBe(0.8);
  t.expect(t.tree.scene.userData.exposure).toBe(0.6);
  t.expect(t.tree.scene.children.find((c) => c.isHemisphereLight).intensity).toBe(1.5);
});

test('a multimesh plays each instance at its own clip speed', async (t) => {
  await t.start(SHAPES);
  const w = t.find('Walkers');
  t.expect(w.clips).toEqual(['wave']);
  t.expect(w.durations).toEqual([2]);
  t.expect(w.loops).toEqual([true]);
  t.expect(Array.from(w.speed)).toEqual([1, 1, 1, 1]);
  for (let i = 0; i < 4; i++) w.play(i, 'wave');
  w.speed[1] = 2;
  w.speed[2] = 0;
  w.speed[3] = -1; // backwards: wraps round to the end of the looping clip
  await t.wait(0.5);
  t.expect(w.time[0]).toBeCloseTo(0.5, 3);
  t.expect(w.time[1]).toBeCloseTo(1, 3);
  t.expect(w.time[2]).toBe(0);
  t.expect(w.time[3]).toBeCloseTo(1.5, 3);
  t.expect(w.instance(1).speed).toBe(2);
});

test('a multimesh uploads colours written straight into its array', async (t) => {
  await t.start(SHAPES);
  const w = t.find('Walkers');
  const mesh = w.children.find((c) => c.isInstancedMesh2);
  t.tree.prepareRender();
  t.expect(mesh.getColorAt(1, new THREE.Color()).toArray()).toEqual([1, 1, 1]);
  w.colors[3] = 1;
  w.colors[4] = 0.25;
  w.colors[5] = 0;
  t.tree.prepareRender();
  t.expect(mesh.getColorAt(1, new THREE.Color()).toArray()).toEqual([1, 0.25, 0]);
  t.expect(mesh.getColorAt(0, new THREE.Color()).toArray()).toEqual([1, 1, 1]);
});

test('a multimesh script field named like one of its arrays is an error', async (t) => {
  const c = new Clash();
  c.count = 2;
  t.expect(error(() => c._enterTree())).toContain("Clash.speed is MultiMesh3D's per-instance clip speed, a Float32Array it makes from count: give your field another name");
});

test('a start builds literal materials afresh: a change a script made in one run does not reach the next', async (t) => {
  await t.start(SHAPES);
  const a = t.find('Twin1').material;
  t.expect(t.find('Twin2').material === a).toBe(true);
  a.color.set('#ffffff'); // a hit flash on the shared material
  t.expect(hex(t.find('Twin2').material)).toBe('#ffffff');
  await t.start(SHAPES);
  t.expect(t.find('Twin1').material === a).toBe(false);
  t.expect(hex(t.find('Twin1').material)).toBe('#e8e8e8');
  t.expect(t.find('Twin1').material === t.find('Twin2').material).toBe(true);
  // the image is kept: it does not load again
  t.expect(t.find('FloorMesh').material.map.image.width).toBe(64);
});

test('a map named by a script field or set at runtime has loaded by the next start or shot', async (t) => {
  await t.start(STRIPED);
  // the image is in no scene's props, so it started loading as the node entered the tree
  t.expect(t.find('Striped').material.map.image.width).toBe(32);
  await t.shot('striped');
  await t.start(SHAPES);
  const box = t.find('Box');
  box.material = { map: 'textures/grid.png' }; // no scene or field names this one
  await t.wait(0.5);
  await t.shot('box-grid');
  t.expect(box.object.material.map.image.width).toBe(8);
});

test('a map that names no file is an error where it was written, also from a field or at runtime', async (t) => {
  await t.start(SHAPES);
  const bad = error(() => (t.find('Box').material = { map: 'textures/nope.png' }));
  t.expect(bad).toContain('scenes/shapes.scene.js:14');
  t.expect(bad).toContain('MeshInstance3D.material.map: there is no file textures/nope.png in the game folder (images in the game: ');
  t.expect(bad).toContain('textures/checker.png, textures/grid.png, textures/stripes.png)');
  t.expect(error(() => new Unmapped()._enterTree())).toContain('Unmapped.material.map: there is no file textures/nope.png in the game folder');
  // the node keeps the material it had
  t.expect(hex(t.find('Box').object.material)).toBe('#d9534f');
});
