import { test } from 'draum/test';

const meshes = (a) => {
  let n = 0;
  a.model?.traverse((o) => {
    if (o.isMesh) n++;
  });
  return n;
};
const shadowed = (a) => {
  const flags = [];
  a.model.traverse((o) => {
    if (o.isMesh) flags.push(o.castShadow && o.receiveShadow);
  });
  return flags;
};

test('an Asset src change rebuilds it: an asset loaded with the game at once, another once it loads', async (t) => {
  await t.start('scenes/assets.scene.js');
  await t.wait(1);
  const prop = t.find('Prop');
  t.expect(meshes(prop)).toBe(1);
  prop.src = 'assets/two.asset.js';
  await t.ticks(1);
  t.expect(meshes(prop)).toBe(2);
  t.expect(prop.status).toBe('ok');
  prop.src = 'assets/three.asset.js';
  await t.until(() => meshes(prop) === 3, { within: 0.1 });
  // the old model is gone
  t.expect(prop.children.length).toBe(1);
});

test('an Asset params change rebuilds it, a new object or a change in place; an equal object keeps it', async (t) => {
  await t.start('scenes/assets.scene.js');
  await t.wait(1);
  const rows = t.find('Rows');
  t.expect(meshes(rows)).toBe(2);
  rows.params = { rows: 4 };
  await t.until(() => meshes(rows) === 4, { within: 0.1 });
  rows.params.rows = 5;
  await t.until(() => meshes(rows) === 5, { within: 0.1 });
  t.expect(rows.values.rows).toBe(5);
  // an equal object: the same model
  const model = rows.model;
  rows.params = { rows: 5 };
  await t.ticks(3);
  t.expect(rows.model).toBe(model);
  // a value that is an object, changed inside
  rows.params = { rows: 5, note: { n: 1 } };
  await t.until(() => rows.model !== model, { within: 0.1 });
  const noted = rows.model;
  rows.params.note.n = 2;
  await t.until(() => rows.model !== noted, { within: 0.1 });
});

test('an Asset taken out of the tree while its new model loads gets that model when it is back', async (t) => {
  await t.start('scenes/assets.scene.js');
  await t.wait(1);
  const prop = t.find('Prop');
  const parent = prop.getParent();
  prop.src = 'assets/three.asset.js';
  // the next tick starts the load; it arrives while the prop is out
  await t.ticks(1);
  parent.removeChild(prop);
  await t.ticks(5);
  t.expect(meshes(prop)).toBe(1);
  parent.addChild(prop);
  await t.until(() => meshes(prop) === 3, { within: 0.1 });
});

test('Asset shadows apply to the built meshes', async (t) => {
  await t.start('scenes/assets.scene.js');
  await t.wait(1);
  const prop = t.find('Prop');
  t.expect(shadowed(prop)).toEqual([true]);
  prop.shadows = false;
  await t.ticks(1);
  t.expect(shadowed(prop)).toEqual([false]);
  prop.shadows = true;
  await t.ticks(1);
  t.expect(shadowed(prop)).toEqual([true]);
});
