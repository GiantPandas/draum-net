import { test } from 'draum/test';

test('left and right switch lanes and stop at the edges', async (t) => {
  const runner = t.find('Runner');
  t.press('left');
  await t.wait(0.5);
  t.expect(runner.currentLane).toBe(0);
  t.expect(runner.player.position.x).toBeCloseTo(-2.5, 1);
  t.press('left');                      // already in the left lane: stays
  await t.wait(0.3);
  t.expect(runner.currentLane).toBe(0);
  t.press('right');
  await t.wait(0.3);
  t.press('right');
  await t.wait(0.5);
  t.expect(runner.currentLane).toBe(2);
  t.expect(runner.player.position.x).toBeCloseTo(2.5, 1);
});

test('a jump goes up and lands back on the ground', async (t) => {
  const runner = t.find('Runner');
  t.press('jump');
  await t.wait(0.4);
  t.expect(runner.player.position.y).toBeGreaterThan(2);
  t.expect(runner.isJumping).toBe(true);
  await t.wait(0.8);
  t.expect(runner.player.position.y).toBe(0.5);
  t.expect(runner.isJumping).toBe(false);
});

test('standing still ends the game, and a click starts over', async (t) => {
  const runner = t.find('Runner');
  await t.until(() => runner.gameOver, { within: 30 });
  t.log('game over with score', Math.floor(runner.score));
  t.expect(runner.score).toBeGreaterThan(10);
  t.expect(t.tree.ui.$('#gameover').style.display).toBe('flex');
  await t.shot('game-over');
  t.click('#gameover');
  await t.wait(0.2);
  t.expect(runner.gameOver).toBe(false);
  t.expect(runner.score).toBeLessThan(3);
  t.expect(runner.obstacles.length).toBe(0);
  t.expect(t.tree.ui.$('#gameover').style.display).toBe('none');
});

test('a bot that changes lanes survives 30 s', async (t) => {
  const runner = t.find('Runner');
  const LANES = [-2.5, 0, 2.5];
  // the nearest obstacle ahead in each lane (z distance in front of the player), Infinity when the lane is clear
  const ahead = () => LANES.map((x) => Math.min(Infinity, ...runner.obstacles
    .filter((o) => Math.abs(o.position.x - x) < 0.1 && o.position.z < 1.5)
    .map((o) => -o.position.z)));
  t.drive((tree) => {
    const free = ahead();
    const cur = runner.currentLane;
    let want = cur;
    if (free[cur] < 25) want = [0, 1, 2].sort((a, b) => free[b] - free[a] || Math.abs(a - cur) - Math.abs(b - cur))[0];
    const step = tree.tick % 2 === 0;    // let go every other tick so each press is a new press
    return {
      left: step && want < cur,
      right: step && want > cur,
      jump: free[cur] < 3,
    };
  });
  await t.wait(30);
  t.log('score after 30 s', Math.floor(runner.score), 'speed', runner.speed.toFixed(1));
  t.expect(runner.gameOver).toBe(false);
  await t.shot('bot-30s');
});
