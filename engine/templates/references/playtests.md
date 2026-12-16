# Playtests

This covers playtest files: `test()` and its options, the `t` object (input, waiting, finding nodes, matchers,
logs and shots), what each test starts with, what fails a test, the report, and looking at a test's moments again.
The CLI command and its flags are in cli.md; testing plain three.js code (keys, clicks, raw objects) has a worked
example in threejs-style.md.

Contents: A playtest file · Input · Waiting and time · Finding and checking · Logs and shots · Each test starts fresh ·
What fails a test · The report · Looking at a test again

## A playtest file

```js
// playtests/level1.test.js
import { test } from 'draum/test';

test('holding right reaches the flag within 20 s', async (t) => {
  t.hold('right');                                         // t.hold(action, strength?), t.release(action)
  t.press('jump');                                         // a 0.1 s press now (t.press('jump', 0.4))
  await t.until(() => t.find('Player').position.x > 30, { within: 20 });
  t.log('reached the flag', t.find('Player').position);    // a line in the test's log, with the game time
  t.expect(t.tree.ended).toBeNull();                       // or { result, tick, time } once the game quit
});

test('a jump clears the first gap', async (t) => {
  t.drive((tree) => ({ right: true, jump: tree.find('Player').position.x > 4.5 }));   // a bot: actions from the state
  await t.wait(3);                                         // game seconds, as fast as the machine runs
  t.expect(t.find('Player').position.y).toBeGreaterThan(0);
  await t.shot('after-gap');                               // a screenshot, listed in the report
});
```

`test(name, fn)` or `test(name, { storage }, fn)`; `test.skip(…)` and `test.only(…)` as usual. `storage` is written
to localStorage before the game starts: `test('loads the best score', { storage: { best: '12' } }, async (t) => …)`.

Await every `t.*` call that returns a promise (`t.wait`, `t.ticks`, `t.until`, `t.start`, `t.shot`). Without the await
the test goes on before the ticks run, and `draum check` fails on it:

```
  error  playtests/playtest-await.test.js:5:3  playtest-await: t.wait(...) returns a promise: without await the test goes on before the ticks run. Write await t.wait(...)
```

## Input

- `t.hold(action, strength?)`, `t.release(action)`, `t.press(action, seconds?)` (0.1 s by default).
- `t.drive(fn)` sets actions every tick from the game state: `fn(tree)` returns `{ action: true }` or a strength from
  0 to 1 (`{ thrust: 0.5 }`); `t.drive(null)` stops it.
- `t.key(code, seconds?)` presses a key (a `KeyboardEvent.code`: `'KeyR'`, `'Space'`, `'ArrowLeft'`) from the next
  tick, for one tick by default. The game's keydown and keyup listeners get it, and the actions bound to the key are
  held meanwhile. A name that is not a key code fails the test with examples.
- `t.click('#start')` clicks the centre of the element a CSS selector matches, and `t.click(640, 360)` a point of the
  view in pixels, at the next tick. The game's pointer, mouse and click listeners get it; on a `data-action` element
  it presses that action. A selector that matches nothing fails the test and lists the elements with ids.
- `t.pointer(x, y, { down, button })` moves the pointer to a point of the view in pixels at the next tick, with a
  pointermove whose movementX and movementY are the distance from where it was (so under pointer lock it turns a
  mouse-look camera); `down: true` or `false` presses or releases the button there.
- `t.wheel(dy)` turns the mouse wheel at the next tick (deltaY in pixels, positive scrolls down).

Actions held with no key behind them also send their first key's events, so a game that reads keys itself moves too
(input.md, "The keys behind actions").

## Waiting and time

Time moves only in `await t.wait(seconds)`, `await t.ticks(n)` and `await t.until(fn, { within })` (10 s by
default), as fast as the machine goes. `t.until` returns the game time it came true at. A `setTimeout` or
`requestAnimationFrame` in a test is on game time too, so a test that waits on one outside these calls fails after 2
seconds of real time: `the test is waiting for game time, which moves only in t.wait, t.ticks and t.until. …`.

`await t.start('scenes/x.scene.js', { seed })` starts the game again (the main scene and the game's seed by default).
`t.time` and `t.tick` count from the latest start, `t.totalTime` and `t.totalTicks` from the first.

## Finding and checking

`t.find(name)` is a node by name; it fails the test when no node has that name. To check that a node is gone, use
`t.tree.find(name)`, which returns null. `t.tree` is the running tree (scripts.md, "The tree").

Matchers: `t.expect(v).toBe toEqual toBeCloseTo(x, digits) toBeGreaterThan toBeGreaterThanOrEqual toBeLessThan
toBeLessThanOrEqual toBeTruthy toBeFalsy toBeNull toContain`, and `.not`.

## Logs and shots

`t.log(…)`, `console.log` in a test and `print` in the game's scripts go into the test's log, shown under the test in
the report with the game time. `await t.shot(label)` saves a screenshot, listed in the report. HUD CSS transitions
show their end state in shots (hud-and-sound.md).

## Each test starts fresh

Each test starts the main scene fresh with the game's seed, in a page of its own. What one test leaves in its page
does not reach the next: module state, window globals, timers, listeners, `requestAnimationFrame` loops,
localStorage, IndexedDB, cookies, Cache Storage, the seed and the boot stream of random numbers. So tests can run in
any order, alone (`--grep`) or together, and give the same result. Within one test, `t.start()` keeps the page: module
state lasts (scripts.md, "Module state").

## What fails a test

- A matcher that does not hold, an `until` that is not true in time (it prints where the notable nodes were) or
  whose game quits first, and `t.find` of a name no node has.
- An error the game throws, with its file and line, also one thrown after an `await` in a hook, timer, listener or
  signal handler.
- A promise the game never returns (a bare `fetch().then(…)` that throws) does not fail the test. It shows as a
  `page error:` line under the test, with its file and line:

```
playtests/main.test.js
  ✓ runs a second  (game time 1.00 s, 40 ms)
    page error: no level in a  scripts/probe.js:7:13
```

## The report

```
playtests/main.test.js
  ✓ holding right picks up the first coin  (game time 0.38 s, 60 ms)
  ✓ the player lands on the ground  (game time 1.00 s, 61 ms)

each test's log and input: .draum/traces/test-<file>-<test>.json (see --replay <file> --at <seconds> shows a moment of it)
time: 0.75 s, each test in a fresh page

2 passed
```

A failed test prints why, where, the notable nodes, its log and its trace file, and `draum playtest` exits 1:

```
playtests/all.test.js
  ✗ holding right picks up every coin  (game time 3.00 s, 77 ms)
      not true within 3 s (at 3.00 s): () => t.find('Player').coins === 3
      at playtests/all.test.js:5
      nodes at 3.00 s:
      Main/Player  Player: CharacterBody3D  at (18, -7.28, 0)  vel (6, -12.43, 0)  in air  · speed=6 jumpSpeed=7.5 coins=1
      Main/Coin2  Coin: Area3D  at (-3, 1, -2)
      Main/Coin3  Coin: Area3D  at (4, 2, -3)
      Main/Camera  FollowCamera: Camera3D  at (17.05, 0.44, 10)  · target="Player" offset=(0, 6, 10) smoothing=6
      replay: .draum/traces/test-all-holding-right-picks-up-every-coin.json (draum see --replay .draum/traces/test-all-holding-right-picks-up-every-coin.json --at <seconds> shows any moment)

each test's log and input: .draum/traces/test-<file>-<test>.json (see --replay <file> --at <seconds> shows a moment of it)
time: 0.57 s, each test in a fresh page

0 passed, 1 failed
```

## Looking at a test again

Every test writes its log and input recording to `.draum/traces/test-<file>-<test>.json`, lower-cased with dashes
(`test-level1-a-jump-clears-the-first-gap.json`). `--replay` with that file runs the test again to a moment:
`draum see --replay <trace> --at 2.5` shows it, and `draum inspect Player --replay <trace> --at 2.5`,
`draum tree --replay …` and `draum run --replay …` show the state then. After `t.start`, the recording holds only the
latest start, and `--at` counts from it.

```
$ draum inspect Player --replay .draum/traces/test-all-holding-right-picks-up-every-coin.json --at 1
Starter · scenes/main.scene.js · seed 1 · at 1.00 s (60 ticks)
input: the test "holding right picks up every coin" of playtests/all.test.js run again from .draum/traces/test-all-holding-right-picks-up-every-coin.json, to 1.00 s of its start
replay: matches the recording (1 checkpoint, last at tick 60)
Main/Player  Player: CharacterBody3D
made at: scenes/main.scene.js:19:3
position (6, 0.82, 0) (global (6, 0.82, 0))  rotation (0, 0, 0)  scale (1, 1, 1)
…
```
