import { test } from 'draum/test';
import { runner } from './bot.js';

test('a bot that runs right and jumps reaches the chest within 20 s and wins', async (t) => {
  t.drive(runner());
  await t.until(() => t.find('Player').position.x > 38, { within: 12 });
  await t.shot('on-the-lift');
  await t.until(() => t.find('Level').won, { within: 20 - t.tree.time });
  t.expect(t.find('Chest').opened).toBe(true);
  t.expect(t.tree.ui.$('#win').style.display).not.toBe('none');
  await t.wait(1.2);                                                // the lid swings open
  await t.shot('chest-opened');
  await t.until(() => t.tree.ended !== null, { within: 3 });
  t.expect(t.tree.ended.result).toBe('won');
});

test('falling into the first gap puts the knight back at the start', async (t) => {
  t.hold('right');                                                // no jumping: off the edge of the first ground
  await t.until(() => t.find('Player').respawns === 1, { within: 6 });
  t.release('right');
  const p = t.find('Player');
  t.expect(p.position.x).toBeCloseTo(0, 0);
  t.expect(p.position.y).toBeGreaterThan(0.5);
});

test('after touching a checkpoint, a fall puts the knight back there, not at the start', async (t) => {
  t.drive(runner({ jumps: true }));
  await t.until(() => t.find('Level').checkpoint === 'Checkpoint1', { within: 6 });
  t.expect(t.find('Checkpoint1').active).toBe(true);
  // Keep going but stop jumping once past the first ledge: the next gap (x 26–29) swallows the knight.
  await t.until(() => t.find('Player').position.x > 23.5, { within: 6 });
  t.drive(runner({ jumps: false }));
  await t.until(() => t.find('Player').respawns === 1, { within: 6 });
  t.drive(() => ({}));
  const p = t.find('Player');
  t.expect(p.position.x).toBeCloseTo(16.5, 0);
  t.expect(p.position.x).toBeGreaterThan(10);
  await t.wait(0.5);
  t.expect(p.isOnFloor()).toBe(true);
  await t.shot('back-at-checkpoint1');
});

test('the second checkpoint takes over from the first', async (t) => {
  t.drive(runner());
  await t.until(() => t.find('Level').checkpoint === 'Checkpoint2', { within: 16 });
  t.expect(t.find('Checkpoint1').active).toBe(true);
  t.expect(t.find('Checkpoint2').active).toBe(true);
  await t.until(() => t.find('Player').position.x > 50, { within: 5 });
  t.drive(runner({ jumps: false }));                              // into the gap at x 53–56.5
  await t.until(() => t.find('Player').respawns === 1, { within: 6 });
  t.expect(t.find('Player').position.x).toBeCloseTo(45.5, 0);
});
