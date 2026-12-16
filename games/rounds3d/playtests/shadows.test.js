// shadowAutoRange gate (C-1). The engine's auto-range sun fits its shadow box to the scene's shadow-relevant
// content, so the whole arena stays shadowed from any camera angle — the old camera-following ±20 box drifted off
// the island and the far half (pillars, south satellite) lost all shadows, drifting with the orbit. This checks the
// frustum the engine measured laterally covers (and is centred on) the shadow-relevant bounds — the visible meshes
// that cast or receive shadows, recomputed here independently — and saves a shot of the arena so a person can see
// the shadows land.
import { test } from 'draum/test';
import * as THREE from 'three';

// What actually lands in a shadow map: the visible meshes that cast or receive shadows. Hidden props (pooled
// bullets parked below the map, inactive arena levels) and non-casting scenery (cloud drifts) are left out — the
// same semantic the engine measures. Recomputed here, independently, to check the engine's frustum against it.
function shadowRelevantBounds(scene) {
  const out = new THREE.Box3();
  const b = new THREE.Box3();
  scene.updateWorldMatrix(true, true);
  const visit = (o) => {
    if (!o.visible) return; // an invisible node takes its whole subtree with it
    if (o.isMesh && o.geometry && (o.castShadow || o.receiveShadow)) {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      if (o.geometry.boundingBox) {
        b.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
        out.union(b);
      }
    }
    for (const c of o.children) visit(c);
  };
  visit(scene);
  return out;
}

test('the Sun\'s shadowAutoRange fits the shadow box to the shadowed content', async (t) => {
  await t.wait(0.3); // let the scene settle
  // leave the menu for the test range so the shot shows the arena, not the lobby overlay
  t.click('#testBtn');
  await t.wait(0.6);
  // render first: engine.step() does not draw, but a shot calls engine.render(), which runs prepareRender and
  // therefore the light's _preRender that measures the scene and sets the frustum. hideHud leaves the HUD out so the
  // shot is a clean 3D frame of the arena.
  const shot = await t.shot("shadow-auto-range", { hideHud: true });
  const sun = t.find('Sun');
  const l = sun.light;
  const cam = l.shadow.camera;

  const sphere = shadowRelevantBounds(t.tree.scene).getBoundingSphere(new THREE.Sphere());
  t.log(`shadow-relevant sphere: centre (${sphere.center.x.toFixed(1)}, ${sphere.center.y.toFixed(1)}, ${sphere.center.z.toFixed(1)}), radius ${sphere.radius.toFixed(1)}`);
  t.log(`shadow frustum: half-extent ${cam.right.toFixed(1)}, near ${cam.near}, far ${cam.far.toFixed(1)}; target (${l.target.position.x.toFixed(1)}, ${l.target.position.y.toFixed(1)}, ${l.target.position.z.toFixed(1)})`);

  t.expect(sun.shadowAutoRange).toBe(true);
  // the box is at least as wide as the shadowed content, and wider than the old ±20 default that lost the far half
  t.expect(cam.right).toBeGreaterThanOrEqual(sphere.radius);
  t.expect(cam.right).toBeGreaterThan(20);
  // it is centred on the shadowed content, not on a point in front of the camera or a parked prop below the map
  t.expect(l.target.position.distanceTo(sphere.center)).toBeLessThanOrEqual(1);
  // depth covers the sphere sitting `back + radius` in front of the light (far = 2·radius + 150 by construction)
  t.expect(cam.far).toBeGreaterThan(2 * sphere.radius);

  if (shot) t.log('arena shot:', shot);
});
