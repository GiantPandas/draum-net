// A twin-stick bot for playtests: aims at the nearest enemy with analog strengths and kites away from the pack.
export function arenaBot(tree) {
  const player = tree.find('Player');
  if (!player || player.dead) return {};
  const p = player.globalPosition;
  const enemies = tree.getNodesInGroup('enemy');
  const out = {};

  let best = null;
  let bestD = Infinity;
  for (const e of enemies) {
    const d = e.globalPosition.distanceTo(p);
    if (d < bestD) { bestD = d; best = e; }
  }
  if (best) {
    const q = best.globalPosition;
    const dx = q.x - p.x;
    const dz = q.z - p.z;
    const len = Math.hypot(dx, dz) || 1;
    out.aim_right = Math.max(0, dx / len);
    out.aim_left = Math.max(0, -dx / len);
    out.aim_down = Math.max(0, dz / len);
    out.aim_up = Math.max(0, -dz / len);
  }

  // flee from close enemies, with a pull back toward the middle so it does not get pinned on a wall
  let fx = -p.x * 0.03;
  let fz = -p.z * 0.03;
  for (const e of enemies) {
    const q = e.globalPosition;
    const dx = p.x - q.x;
    const dz = p.z - q.z;
    const d2 = dx * dx + dz * dz + 0.01;
    if (d2 < 36) { fx += dx / d2; fz += dz / d2; }
  }
  const f = Math.hypot(fx, fz);
  if (f > 0.05) {
    out.right = Math.max(0, fx / f);
    out.left = Math.max(0, -fx / f);
    out.down = Math.max(0, fz / f);
    out.up = Math.max(0, -fz / f);
  }
  return out;
}
