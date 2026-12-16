import { test } from 'draum/test';

// A kiting bot: runs away from the nearby horde while circling the centre at about 22 m, which keeps it off the walls.
function kite(tree) {
  const p = tree.find('Player').position;
  const h = tree.find('Horde');
  const P = h.positions, A = h.active;
  let fx = 0, fz = 0;
  for (let i = 0; i < h.count; i++) {
    if (!A[i]) continue;
    const dx = p.x - P[i * 3], dz = p.z - P[i * 3 + 2];
    const d2 = dx * dx + dz * dz;
    if (d2 > 100) continue;
    const w = 1 / (d2 + 0.5);
    fx += dx * w; fz += dz * w;
  }
  const l0 = Math.hypot(fx, fz) || 1;
  fx /= l0; fz /= l0;
  // circle round the centre at about 22 m: tangent plus a spring toward that ring
  const r = Math.hypot(p.x, p.z) || 1;
  const tx = -p.z / r, tz = p.x / r;
  const spring = (22 - r) * 0.12;
  fx += tx * 0.8 + (p.x / r) * spring;
  fz += tz * 0.8 + (p.z / r) * spring;
  const l = Math.hypot(fx, fz) || 1;
  fx /= l; fz /= l;
  return { left: fx < -0.38, right: fx > 0.38, forward: fz < -0.38, back: fz > 0.38 };
}

test('a bot that circles the arena away from the horde survives 60 s', async (t) => {
  t.drive(kite);
  await t.wait(30);
  await t.shot('kiting-at-30s');
  await t.wait(31);
  t.expect(t.tree.ended && t.tree.ended.result).toBe('survived');
  t.expect(t.find('Player').kills).toBeGreaterThan(300);
  await t.shot('survived');
});
