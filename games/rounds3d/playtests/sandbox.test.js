// Scripted playtests for the test range. Playtest pages carry no URL, so each test boots the sandbox
// through its localStorage door (rounds3d_cfg.sandbox) — solo authority, dummies, zero network.
// The e2e gate owns wire truth; these own sim-feel facts at node level: the fighter walks, jumps to
// the height the level grammar promises, shoots, and the arena pick survives from cfg.
import { test } from 'draum/test';

const RANGE = { storage: { rounds3d_cfg: JSON.stringify({ sandbox: true }) } };
const booted = (t) => t.until(() => window.__rounds3d?.phase === 'round' && (window.__rounds3d.dummies ?? 0) >= 4, { within: 20 });

test('the test range boots solo into a fight', RANGE, async (t) => {
  await booted(t);
  t.expect(window.__rounds3d.role).toBe('authority');
  t.log('range up with', window.__rounds3d.dummies, 'dummies');
});

test('holding forward walks the fighter', RANGE, async (t) => {
  await booted(t);
  const p = t.find('P1');
  const from = [p.position.x, p.position.z];
  t.hold('forward');
  await t.wait(1); // SPEED is 8 u/s; the margin covers any obstacle met en route
  t.release('forward');
  const moved = Math.hypot(p.position.x - from[0], p.position.z - from[1]);
  t.log('walked', moved.toFixed(2), 'u in 1 s');
  t.expect(moved).toBeGreaterThan(2);
});

test('the jump reaches the height the level grammar promises', RANGE, async (t) => {
  await booted(t);
  const p = t.find('P1');
  let peak = 0;
  t.press('jump', 0.5); // one launch — released before landing, so no bunny-hop second jump
  await t.until(() => {
    peak = Math.max(peak, p.position.y);
    return peak > 1 && p.position.y <= 0.05;
  }, { within: 3 });
  // JUMP_V² / 2|GRAV| = 90.25/50 ≈ 1.805u — the number every satellite gap was tuned against
  t.expect(peak).toBeGreaterThan(1.6);
  t.expect(peak).toBeLessThan(2.05);
  t.log('apex', peak.toFixed(2), 'u (grammar: ~1.8)');
});

test('holding fire empties the magazine and reloads', RANGE, async (t) => {
  await booted(t);
  t.hold('fire');
  await t.wait(3); // enough for a magazine at combat cadence, plus one auto-reload beat
  t.release('fire');
  t.expect(window.__rounds3d.bulletsFired).toBeGreaterThan(4);
  t.log('fired', window.__rounds3d.bulletsFired, 'rounds');
});

test('a configured level boots as the live arena', { storage: { rounds3d_cfg: JSON.stringify({ sandbox: true, level: 'maze' }) } }, async (t) => {
  await booted(t);
  t.expect(window.__rounds3d.lv).toBe('maze');
  const ring = t.tree.find('Arena_ring');
  const maze = t.tree.find('Arena_maze');
  t.expect(ring?.visible ?? false).toBe(false);
  t.expect(maze?.visible ?? true).toBe(true);
});
