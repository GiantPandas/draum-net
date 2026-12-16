# Plain three.js style

This covers writing a draum game the way plain three.js code is written: raw THREE objects, window listeners,
`setTimeout`, `THREE.Clock`, loaders and `Math.random`, inside a script. It lists what each habit does here, what
the engine owns, the habit rules `check` reports, how to drive and test plain code, how to mix it with nodes, a
worked example in full, and the limits. Porting a whole three.js page is in porting.md; the node way of doing each
thing is in scripts.md, nodes.md, physics.md and input.md.

Contents: The script shape · Habits and what they do here · Lifetimes of plain code · What the engine owns · The habit
rules · Cameras and lights · Driving and testing plain code · Mixing the styles · A worked example · The limits

## The script shape

Plain code lives in a script class like any other. `ready()` builds the world, adds listeners and starts loads;
`process(dt)` is the frame loop, once per tick. Everything goes on the node with `this.add(object)`:

```js
import * as THREE from 'three';
import { Node3D } from 'draum';

export class Game extends Node3D {
  ready() {
    this.box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: 'tomato' }));
    this.add(this.box);
    window.addEventListener('keydown', (e) => { if (e.code === 'Space') this.box.position.y += 1; });
  }
  process(dt) {
    this.box.rotation.y += dt;
  }
}
```

A scene file with `node(Node3D, { name: 'Main' }, [node(Game, { name: 'Game' })])` and a game.js header make it a
game. The harness puts time, random numbers, input and loads on the game's clock, so this code repeats tick for tick
in `run`, `see`, playtests and replays, as framework code does.

## Habits and what they do here

| Habit | What happens here | Fixture |
|---|---|---|
| `setTimeout`, `setInterval`, `clearTimeout` | work, on game time; intervals belong to their node, timeouts to the scene; `this.after(s, fn)` ties a delay to the node | `habits/h01_timeout` |
| `requestAnimationFrame` | works, once per tick; `process(dt)` is the usual place for per-frame code | `habits/h05_raf` |
| `performance.now()`, `Date.now()`, `new Date()` | game time; Date starts at 2026-01-01 00:00 UTC at tick 0 | `habits/h02_time` |
| `THREE.Clock`, `THREE.Timer` | work, on game time | `habits/h10_clock` |
| `Math.random()` | seeded: in hooks it follows the game's seed and `--seed`; at a module's top level it gives the same numbers on every load | `habits/h03_random` |
| `addEventListener` for keys, pointer, click and wheel on window, document, the canvas or HUD elements | work; `--hold`, `--press`, `t.key`, `t.click`, `t.pointer`, `t.wheel` and replays fire them; added in `ready()`, they go when the node leaves | `habits/h04_keydown`, `input_raw` |
| `requestPointerLock`, PointerLockControls, OrbitControls on the canvas | work; pointer lock is virtual in headless runs | `input_raw` |
| `new THREE.PerspectiveCamera(…)` added with `this.add` | draws when the tree has no Camera3D (the first raw one in tree order), or when `this.tree.camera = cam` chooses it | `habits/verify_portcam`, `habits/h06_renderer` |
| `scene.add(obj)` | use `this.add(obj)` on the node; `this.tree.scene.add` works, but the object goes at the next scene change | `habits/h09_mesh` |
| `new WebGLRenderer`, `new Scene`, `setAnimationLoop`, `appendChild(renderer.domElement)` | not needed: the tree has one scene and one renderer, and `check` warns | `lint/h06_renderer`, `lint/rules` |
| `fetch`, GLTFLoader, TextureLoader (await or callback) | work; relative URLs are relative to the game folder; loads started in `ready()` finish before the first tick | `habits/h11_fetch`, `habits/h14_gltf`, `habits/loads` |
| `async ready()` | works; ticks do not wait for it, except for its loads | `habits/h11_fetch` |
| `document.getElementById`, `document.body.appendChild(el)` and other HUD DOM | works; elements a scene added go at its next change, and ui.html goes back to its first state on `changeScene` and `reloadCurrentScene` | `habits/h07_dom`, `habits/verify_v1` |
| module-level `let` state | lasts as long as the page: `reloadCurrentScene`, `changeScene` and `t.start()` keep it; each run, playtest test and replay, and the studio's Restart, start a fresh page | `habits/h08_module` |
| `localStorage` | each run and each test starts empty; `test(name, { storage }, fn)` fills it | `storage` |
| `crypto.getRandomValues`, Workers and DRACO, WebSocket, XMLHttpRequest, raw `<img>` loads, gamepads read directly | not repeatable; `check` warns (the rules below) | `lint/rules`, `crypto_repeat` |

CSS transitions in ui.html run on real time (hud-and-sound.md).

## Lifetimes of plain code

What a script starts belongs to the node whose code started it (scripts.md, "Lifetimes", has the whole rule). For
plain code that means:

- Listeners, intervals and animation-frame loops added in `ready()` go when the node leaves, so a
  `reloadCurrentScene()` does not double them.
- A node moved to another parent within one tick keeps its listeners, intervals and objects, and its `ready()` does
  not run again. One added back in a later tick runs `ready()` again (scripts.md, "Lifetimes", has that case).
- `setTimeout` belongs to the scene: it fires even after its node was freed, and a scene change cancels it.
- Objects added with `this.add` go with the node. Objects added to `this.tree.scene` and elements added to
  `document.body` go at the next scene change.
- Module-level state stays until the page ends (the table above). Keep state that a restart must reset on the node.

## What the engine owns

The engine makes the renderer, the scene, the canvas and the loop. A script adds objects to its node and code to
`process(dt)`. The canvas is `this.tree.canvas`; it is scaled and centred in the window, so a pointer position is
`(e.clientX - r.left) / r.width` with `r = this.tree.canvas.getBoundingClientRect()`. Window resizes need no code:
the engine sizes the canvas and fixes a raw camera's aspect.

## The habit rules

`check` and `run` name the sites the harness cannot absorb, in a `habits:` block (cli.md, "The habits block").
Errors fail `check`; `// habit-ok: <rule>` on the line (or the line above) silences a rule where the code is right.
What `check` says for each, from the lint fixtures (`lint/rules`, and `footguns/tooling-lint` for the last three):

| Rule | Level | What check says |
|---|---|---|
| `busy-wait` | error | this loop waits on the clock, but game time moves only between ticks, so it never ends. Wait with this.after(seconds, fn), setTimeout or a Timer node |
| `string-timer` | error | setTimeout with a string of code is not supported. Pass a function |
| `playtest-await` | error | t.wait(...) returns a promise: without await the test goes on before the ticks run. Write await t.wait(...) |
| `animation-loop` | warning | the engine runs the loop. Move the per-frame code into process(dt) |
| `second-renderer` | warning | the engine already draws the tree on its own canvas; a second renderer is missing from see and playtest shots and draws over the game in the studio. Put objects in a node with this.add(object) |
| `own-scene` | warning | the tree has one scene (this.tree.scene) and draws only that. Add objects to a node with this.add(object) |
| `append-canvas` | warning | a canvas added to the page is not in see or playtest shots. Draw with nodes, or use ui.html for 2D |
| `async-hook` | warning | ticks do not wait for it: code after its first await runs between ticks. Keep it synchronous and start loads in ready() |
| `xhr` | warning | XMLHttpRequest loads on real time and is not tracked. Use fetch(url) |
| `raw-image` | warning | an <img> loads on real time, so the tick it arrives on changes from run to run. Use await new THREE.TextureLoader().loadAsync(url), or set img.src and then await img.decode() |
| `dynamic-import` | warning | a module imported during the run arrives on real time. Import it at the top of the file |
| `worker` | warning | a worker answers on real time, so its result lands on a different tick in each run. Use plain .glb files or skap assets |
| `websocket` | warning | messages arrive on real time and are not recorded, so runs that use them do not replay. Fine for live multiplayer; keep the game's rules testable without it |
| `remote-url` | warning | headless runs reach only the game folder, so this load fails in run, see, check and playtest. Copy the file into the game folder |
| `gamepad` | warning | raw gamepads are not recorded, so playtests and replays see no pad. Bind pad buttons and sticks to actions in game.js (pad:a, pad:lx+) and read Input |
| `crypto-random` | warning | crypto numbers differ on every run. Use Math.random() or this.tree.random, which are seeded |
| `indexeddb` | warning | IndexedDB keeps data between runs and tests, so runs stop repeating. Use localStorage, which each run and test starts empty |
| `touch-listener` | warning | touch events are not recorded. Listen to pointerdown, pointermove and pointerup, which are |
| `pointer-innerwidth` | warning | the game view is scaled and centred in the window, so clientX / innerWidth is off by the margins in the studio. Use const r = this.tree.canvas.getBoundingClientRect(); x = (e.clientX - r.left) / r.width |
| `ui-text-input` | warning | typing into the HUD is not recorded, so replays and playtests cannot repeat it. Use actions for game input |
| `module-state` | info | module state lasts as long as the page: reloadCurrentScene, changeScene and t.start() keep it. Each run, playtest test and replay, and the studio's Restart, start a fresh page. Keep game state on a node or an autoload |
| `reserved-field` | error | Coin's field "id" is the Object3D id the engine and three.js use; rename it (coinId) |
| `unknown-action` | warning | no action "rigth" in game.js input (actions: jump, left, right) |
| `unknown-sound` | warning | no sound "theme" in game.js sounds (sounds: jump, coin) |

A run adds what only shows while the game runs: `no-camera` (nodes.md, "Cameras"), and a load that is blocked or
gets a 404. An import from a CDN (a three.js page's import map) is an error in the files, and the scene does not load:

```
files:
  error  scripts/probe.js:2:1  import "https://unpkg.com/three@0.160.0/build/three.module.js": a game can import draum, draum/test, three, three/addons/…, skap/runtime, skap/kit, three-bvh-csg, three-mesh-bvh, manifold-3d, @dimforge/rapier3d-compat, @three.ez/instanced-mesh, zzfx and its own files

1 error in the files; fix these and check again
```

Import `three` and `three/addons/…` by those names instead (the fixture is `habits/h12_cdn`).

## Cameras and lights

A raw `PerspectiveCamera` added with `this.add` draws when the tree has no Camera3D (the first raw one in tree
order), and it gets the view's aspect each frame, so `window.innerWidth / window.innerHeight` is fine. A Camera3D
that enters takes over from it, wherever it is in the tree, unless `this.tree.camera = cam` chose the raw one. When
the camera that draws is freed, removed or set `current = false`, the first camera left in tree order draws, a raw
one too. A raw light turns the default light rig off. nodes.md ("Cameras", "Lights") has the whole rule; `run` and
`tree` print what they chose:

```
camera: raw PerspectiveCamera in Main/Arena at (0, 9, 11)
lights: 2 raw lights (the default light rig is off)
```

## Driving and testing plain code

- Keys: `--hold key:ArrowRight@0-1` and `--press key:Space@2` in the CLI, `t.key('ArrowRight', 1)` in a playtest.
  Actions in game.js also send their first key, so `--hold right` fires a `keydown` of `KeyD` if that is the first
  binding of `right` (input.md, "The keys behind actions").
- Clicks and the pointer: `--press click:#start@0.5`, `--press pointer:640,360@1`, `--press wheel:120@1`;
  `t.click('#start')`, `t.click(640, 360)`, `t.pointer(x, y, { down })`, `t.wheel(dy)`. A HUD element takes clicks
  when it is a `<button>`, has `data-action` or has `class="interactive"` (hud-and-sound.md).
- Values: `--trace Arena.player.position.x` reads through a script's fields into raw objects. In a playtest,
  `t.find('Arena').player.position` is the raw mesh itself.
- Logs: `console.log`, `console.info` and `console.warn` in the game show in `run` under `prints:` with their game
  time, as `print(…)` does (a warn line starts `warning: `), and in a playtest's log. `console.error` shows under
  `console errors:` with its file:line (the fixture is `docs/logs`).
- `draum tree` lists the raw objects each node holds, and those added to `tree.scene` under `tree.scene (outside
  nodes)` with the node that added them:

```
  Probe  Probe: Node3D  (0, 1, 0)  scenes/probe.scene.js:12:3
    Body  MeshInstance3D  scenes/probe.scene.js:13:5
tree.scene (outside nodes)  Scene  objects added to tree.scene, not to a node
  Torus  Mesh (raw)  (-3, 1, 0)  added by World/Probe
```

- `draum inspect` prints a field that holds a three.js object as its type, name and place:
  `cam PerspectiveCamera at (0, 9, 11)`, `crate Group "AuxScene" at (-6, 0, -6)`.

## Mixing the styles

Both styles work in one game and one script. A plain game can take nodes one at a time where they help: put a
`CharacterBody3D` with a `CollisionShape3D` in the scene for a player that walks on slopes and steps, read
`Input.getAxis('left', 'right')` next to a key listener, or add a `Camera3D` that follows. Raw objects can be children
of nodes and nodes children of the scene. porting.md lists the nodes worth moving to and what each gives.

## A worked example

A gem-collecting game in plain style: a raw camera, raw lights, raw meshes, a glTF crate, window key listeners, a
button, a Clock, an interval and a timeout. It is `test/fixtures/docs/plain_style` in the draum repository, and its
check and playtests run in draum's own tests.

```js
// test/fixtures/docs/plain_style/game.js
export const game = {
  format: 1,
  name: 'Gem Grab',
  main: 'scenes/main.scene.js',
  seed: 1,
  view: [1280, 720],
};
```

```js
// test/fixtures/docs/plain_style/scenes/main.scene.js
import { node, Node3D } from 'draum';
import { Arena } from '../scripts/arena.js';

export default node(Node3D, { name: 'Main' }, [
  node(Arena, { name: 'Arena' }),
]);
```

<!-- test/fixtures/docs/plain_style/ui.html -->
```html
<style>
  .hud { position: absolute; left: 24px; top: 20px; font: 600 28px system-ui, sans-serif; color: #fff; text-shadow: 0 2px 6px #0008 }
  #again { position: absolute; right: 24px; top: 20px; font: 600 22px system-ui, sans-serif; padding: 8px 16px }
</style>
<div class="hud">Gems: <span id="score">0</span> · Time: <span id="time">20</span></div>
<button id="again">Again</button>
```

```js
// test/fixtures/docs/plain_style/scripts/arena.js
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Node3D } from 'draum';

const keys = {};
const GEM_COUNT = 4 + Math.floor(Math.random() * 4); // at module scope: the same count on every load

export class Arena extends Node3D {
  speed = 4;
  score = 0;
  timeLeft = 20;
  crate = null;

  ready() {
    this.cam = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 100);
    this.cam.position.set(0, 9, 11);
    this.cam.lookAt(0, 0, 0);
    this.add(this.cam);

    this.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.5));
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(5, 10, 5);
    this.add(sun);

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshStandardMaterial({ color: 0x3a7d44 }));
    ground.rotation.x = -Math.PI / 2;
    this.add(ground);

    this.player = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xffcc00 }));
    this.player.position.y = 0.5;
    this.add(this.player);

    this.gems = new THREE.Group();
    for (let i = 0; i < GEM_COUNT; i++) {
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.4), new THREE.MeshStandardMaterial({ color: 0x44ddff }));
      gem.position.set(Math.random() * 16 - 8, 0.5, Math.random() * 16 - 8); // in ready(): follows --seed
      this.gems.add(gem);
    }
    this.add(this.gems);

    new GLTFLoader().load('models/crate.glb', (gltf) => {
      gltf.scene.position.set(-6, 0, -6);
      this.add(gltf.scene);
      this.crate = gltf.scene;
    });

    window.addEventListener('keydown', (e) => { keys[e.code] = true; });
    window.addEventListener('keyup', (e) => { keys[e.code] = false; });
    document.getElementById('again').addEventListener('click', () => this.tree.reloadCurrentScene());

    this.clock = new THREE.Clock();
    const countdown = setInterval(() => {
      this.timeLeft--;
      document.getElementById('time').textContent = this.timeLeft;
      if (this.timeLeft === 0) clearInterval(countdown);
    }, 1000);
    setTimeout(() => this.player.material.color.set(0xff8800), 2000);
  }

  process() {
    const dt = this.clock.getDelta();
    if (this.timeLeft === 0) return;
    const p = this.player.position;
    if (keys.ArrowRight) p.x += this.speed * dt;
    if (keys.ArrowLeft) p.x -= this.speed * dt;
    if (keys.ArrowDown) p.z += this.speed * dt;
    if (keys.ArrowUp) p.z -= this.speed * dt;
    for (const gem of this.gems.children) {
      gem.rotation.y += dt * 2;
      if (gem.visible && gem.position.distanceTo(p) < 0.9) {
        gem.visible = false;
        this.score++;
        document.getElementById('score').textContent = this.score;
      }
    }
  }
}
```

```js
// test/fixtures/docs/plain_style/playtests/main.test.js
import { test } from 'draum/test';

test('the arrow keys move the player', async (t) => {
  const arena = t.find('Arena');
  t.key('ArrowRight', 1);
  await t.wait(1.5);
  t.expect(arena.player.position.x).toBeGreaterThan(3.5);
});

test('walking onto a gem collects it', async (t) => {
  const arena = t.find('Arena');
  const gem = arena.gems.children[0].position;
  t.key(gem.x > 0 ? 'ArrowRight' : 'ArrowLeft', Math.abs(gem.x) / arena.speed);
  t.key(gem.z > 0 ? 'ArrowDown' : 'ArrowUp', Math.abs(gem.z) / arena.speed);
  await t.until(() => arena.score >= 1, { within: 5 });
  t.expect(t.tree.ui.$('#score').textContent).toBe(String(arena.score));
});

test('the countdown runs on game time', async (t) => {
  const arena = t.find('Arena');
  const at = await t.until(() => arena.timeLeft === 17);
  t.expect(at).toBeCloseTo(3, 1);
});

test('the crate is in the scene before the first tick', async (t) => {
  t.expect(t.tick).toBe(0);
  t.expect(t.find('Arena').crate).not.toBeNull();
});

test('Again starts over', async (t) => {
  await t.wait(2.5);
  t.click('#again');
  await t.wait(0.1);
  const arena = t.find('Arena');
  t.expect(arena.timeLeft).toBe(20);
  t.expect(t.tree.ui.$('#time').textContent).toBe('20');
});
```

The glTF file is `models/crate.glb` in the game folder. `draum check`:

```
Gem Grab · 4 files · main scenes/main.scene.js · 60 ticks/s · view 1280×720
scenes (each made once, nothing run):
  ok     scenes/main.scene.js  2 nodes
input: none
ran 2.00 s of scenes/main.scene.js with no input: no errors, 0 warnings
repeatable: yes (120 ticks, run in one go and in 7-tick steps with draws and pauses between)

ok
```

A run that holds the right arrow for a second and traces the player and the clock:

```
$ draum run --seconds 3 --hold key:ArrowRight@0-1 --trace Arena.player.position.x,Arena.timeLeft
Gem Grab · scenes/main.scene.js · seed 1 · 3.00 s (180 ticks) in 0.06 s
input: key:ArrowRight held 0–1 s
nodes at 3.00 s:
  Main/Arena  Arena: Node3D  at (0, 0, 0)  · speed=4 score=1 timeLeft=18 crate={"object":"AuxScene"} cam={"object":"PerspectiveCamera"} player={"object":"Mesh"} gems={"object":"Group"} clock=Clock
ui: #score "1", #time "18", #again "Again"
camera: raw PerspectiveCamera in Main/Arena at (0, 9, 11)
lights: 2 raw lights (the default light rig is off)
trace:
  t    Arena.player.position.x  Arena.timeLeft
  0    0                        20
  0.5  1.93                     20
  1    3.93                     20
  1.5  3.93                     19
  2    3.93                     19
  2.5  3.93                     18
  3    3.93                     18
…
```

The player moves 4 m/s for the second the key is down (the Clock's first `getDelta()` is 0, so it ends at 3.93), and
the interval counts down once a second of game time. `draum tree` shows what the script built:

```
Gem Grab · scenes/main.scene.js · seed 1 · at 0.00 s (0 ticks)
name  type  local position  file:line:col of the node() that made it
Main  Node3D  scenes/main.scene.js:4:16
  Arena  Arena: Node3D  scenes/main.scene.js:5:3
    PerspectiveCamera (raw)  (0, 9, 11)  raw three.js object
    HemisphereLight (raw)  (0, 1, 0)  raw three.js object
    DirectionalLight (raw)  (5, 10, 5)  raw three.js object
    Mesh (raw)  raw three.js object
    Mesh (raw)  (0, 0.5, 0)  raw three.js object
    Group (raw)  raw three.js object
    AuxScene  Group (raw)  (-6, 0, -6)  raw three.js object
2 nodes in the tree
camera: raw PerspectiveCamera in Main/Arena at (0, 9, 11)
lights: 2 raw lights (the default light rig is off)
```

The crate is there at tick 0: the load started in `ready()` finished before the first tick. All five playtests pass.
three r187 marks `THREE.Clock` deprecated, and its warning shows in each test's log (`THREE.Timer` reads the same game
time and gives no warning):

```
playtests/main.test.js
  ✓ the arrow keys move the player  (game time 1.50 s, 57 ms)
      log (1):
           0.00 s  warning: THREE.Clock: This module has been deprecated. Please use THREE.Timer instead.
  …
  ✓ Again starts over  (game time 2.60 s, 18 ms)
      log (2):
           0.00 s  warning: THREE.Clock: This module has been deprecated. Please use THREE.Timer instead.
           2.50 s  warning: THREE.Clock: This module has been deprecated. Please use THREE.Timer instead.

each test's log and input: .draum/traces/test-<file>-<test>.json (see --replay <file> --at <seconds> shows a moment of it)
time: 0.97 s, each test in a fresh page

5 passed
```

## The limits

- A session the person recorded in the studio on a scaled stage or at a device pixel ratio of 2 replays in the CLI
  within one pixel of the pointer's place (mouse events carry whole pixels); the studio's own replay is exact.
- The async-hook warning a running game gives names the class (`Probe.process is async: …`) and has no file:line;
  the lint gives the site of an async hook, a method or a field, and `check` and `run` print the lint's line in its
  place.
- `inspect` prints a field that holds a three.js object in one line (`cam PerspectiveCamera at (0, 9, 11)`), not its
  fields; trace a path into it (`--trace Arena.cam.fov`) to see one.
- In live play each finished load is handed over at the next tick, in whatever order loads finish; the recording
  keeps which load came at which tick (`io:<seq>` entries), so a replay gets them in the same order.
- Module state lasts as long as the page: `reloadCurrentScene`, `changeScene` and `t.start()` keep it. Each run,
  playtest test and replay, and the studio's Restart, start a fresh page.
