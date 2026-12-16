# Porting a three.js page

This covers bringing an existing three.js project into draum: what each part of a typical page becomes, the steps in
order, a worked port of a one-file endless runner (the changed parts side by side), its first playtest, and the nodes
worth moving to afterwards. The port can stay in plain three.js style; threejs-style.md says what every plain habit
does here, and scripts.md, input.md and physics.md cover the nodes.

Contents: What each part becomes · The steps · The port, side by side · Checking the port · A first playtest ·
Afterwards: nodes worth moving to

## What each part becomes

| In the page | In draum |
|---|---|
| an import map or a CDN URL for three | `import * as THREE from 'three'` and `three/addons/…`: draum provides them, and a CDN import is an error |
| `new THREE.WebGLRenderer`, `setSize`, `setPixelRatio`, `appendChild(renderer.domElement)` | nothing: the engine owns the renderer and the canvas |
| `new THREE.Scene()`, `scene.background`, `scene.fog` | a scene file; `WorldEnvironment` gives the background and the fog |
| the camera | a raw camera added with `this.add` in `ready()` (it draws when the tree has no Camera3D) |
| `scene.add(obj)` | `this.add(obj)` on the script's node |
| top-level `let` state | class fields, so a restart resets them and `run` and `inspect` show them |
| top-level functions | methods of the script class |
| the page's `<style>` and HUD elements | ui.html: the `<style>` and the elements, with no `<html>` or `<body>`; an element the player clicks gets `class="interactive"` (or is a `<button>`) |
| `new OrbitControls(camera, renderer.domElement)`, PointerLockControls | the same, made in `ready()` on `this.tree.canvas`, the canvas the game draws in; a `controls.update()` the loop called goes in `process(dt)` |
| `window.addEventListener('keydown', …)` | the same code in `ready()`; actions in game.js for those keys let `--hold`, `--press` and `t.press` drive it |
| `requestAnimationFrame(animate)`, `clock.getDelta()`, `renderer.render(scene, camera)` | `process(dt)`, once per tick, with the tick's `dt` |
| the `resize` listener | nothing: the engine sizes the canvas and fixes a raw camera's aspect |
| `Math.random()`, `performance.now()`, `setTimeout` | the same: seeded and on game time |
| `GLTFLoader`, `TextureLoader`, `fetch` | the same, with the files in the game folder and relative paths |

Controls take the game's canvas where the page gave them the renderer's. A drag (`t.pointer` in a playtest) turns
this camera and the wheel moves it away:

```js
// test/fixtures/docs/orbit/scripts/view.js
// …
  ready() {
    this.cam = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 100);
    this.cam.position.set(0, 2, 8);
    this.add(this.cam);
    // …
    // the page passed renderer.domElement; here the canvas is this.tree.canvas
    this.controls = new OrbitControls(this.cam, this.tree.canvas);
  }

  process() {
    this.controls.update();
  }
}
```

## The steps

1. Make the folder: `game.js` with a header (`format`, `name`, `main`, `seed`, `view`), `scenes/main.scene.js`,
   `scripts/<name>.js`, and `ui.html` when the page has a HUD. Copy models and textures into the folder.
2. Move the page's script into one script class: imports at the top, constants and shared geometry at module level,
   the state as class fields, the setup in `ready()`, functions as methods, the loop body in `process(dt)`.
3. Replace `scene.add` with `this.add`, pass `this.tree.canvas` where the page passed `renderer.domElement`, and
   delete the renderer, the scene, the loop and the resize code.
4. Move the scene's background and fog to a `WorldEnvironment` in the scene file, next to the script's node.
5. Move the HUD into ui.html and give clickable elements `class="interactive"`.
6. Add an `input` block to game.js with the keys the listeners read, so the CLI and playtests can press them by
   action.
7. `draum check`, then `draum run` with input, `draum see` at a few moments, and a first playtest.

## The port, side by side

The page is `test/fixtures/docs/port_before/index.html` (one file, three from a CDN); the port is
`test/fixtures/docs/port_after`. Both are in the draum repository, and the port's check and playtests run in draum's
own tests. The blocks below are the parts that changed; `// …` stands for lines left out.

The renderer, the scene and the loop. Before:

```js
// test/fixtures/docs/port_before/index.html
// …
import * as THREE from 'three';
// …
// ---------- Renderer ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);

// ---------- Scene ----------
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87ceeb);
scene.fog = new THREE.Fog(0x87ceeb, 30, 90);
// …
// ---------- Loop ----------
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  if (!gameOver) update(dt);
  renderer.render(scene, camera);
}
animate();

// ---------- Resize ----------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
// …
```

After: the scene file holds the background and the fog, and the loop is `process(dt)`:

```js
// test/fixtures/docs/port_after/scenes/main.scene.js
import { node, Node3D, WorldEnvironment } from 'draum';
import { Runner } from '../scripts/runner.js';

export default node(Node3D, { name: 'Main' }, [
  node(WorldEnvironment, { background: '#87ceeb', fog: { color: '#87ceeb', near: 30, far: 90 } }),
  node(Runner, { name: 'Runner' }),
]);
```

```js
// test/fixtures/docs/port_after/scripts/runner.js
// …
  // ---------- Loop: the engine calls process(dt) once per tick ----------
  process(dt) {
    if (!this.gameOver) this.update(dt);
  }
}
```

The state. Before, top-level variables:

```js
// test/fixtures/docs/port_before/index.html
// …
// ---------- State ----------
let currentLane = 1;
let targetX = LANES[currentLane];
let velocityY = 0;
let isJumping = false;
let speed = START_SPEED;
let score = 0;
let spawnTimer = 0;
let gameOver = false;
const obstacles = [];
// …
```

After, class fields, with the setup in `ready()`:

```js
// test/fixtures/docs/port_after/scripts/runner.js
import * as THREE from 'three';
import { Node3D } from 'draum';
// …
export class Runner extends Node3D {
  // ---------- State ----------
  currentLane = 1;
  targetX = LANES[1];
  velocityY = 0;
  isJumping = false;
  speed = START_SPEED;
  score = 0;
  spawnTimer = 0;
  gameOver = false;
  obstacles = [];

  ready() {
    // ---------- Camera ----------
// …
```

`scene.add` becomes `this.add`, and functions become methods. Before:

```js
// test/fixtures/docs/port_before/index.html
// …
function spawnObstacle() {
  const lane = Math.floor(Math.random() * 3);
  const obstacle = new THREE.Mesh(obstacleGeo, obstacleMat);
  obstacle.position.set(LANES[lane], 0.75, SPAWN_DISTANCE);
  obstacle.castShadow = true;
  scene.add(obstacle);
  obstacles.push(obstacle);
// …
```

After:

```js
// test/fixtures/docs/port_after/scripts/runner.js
// …
  spawnObstacle() {
    const lane = Math.floor(Math.random() * 3);
    const obstacle = new THREE.Mesh(obstacleGeo, obstacleMat);
    obstacle.position.set(LANES[lane], 0.75, SPAWN_DISTANCE);
    obstacle.castShadow = true;
    this.add(obstacle);
    this.obstacles.push(obstacle);
// …
```

The key listener stays a key listener, inside `ready()`, calling methods:

```js
// test/fixtures/docs/port_after/scripts/runner.js
// …
    // ---------- Input ----------
    window.addEventListener('keydown', (e) => {
      if (this.gameOver) {
        if (e.code === 'KeyR' || e.code === 'Space') this.restart();
        return;
      }
      switch (e.code) {
        case 'ArrowLeft': case 'KeyA': this.moveLeft(); break;
// …
```

game.js names those keys as actions. The listener still reads `e.code`; the actions let `--press left@1` and
`t.press('left')` send `ArrowLeft`, the first key of `left`:

```js
// test/fixtures/docs/port_after/game.js
// …
export const input = {
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  jump: ['ArrowUp', 'KeyW', 'Space'],
  restart: ['KeyR', 'Space'],
};
// …
```

The HUD. The page's `<style>` and body elements go to ui.html as they were, except that the game-over panel takes
clicks, so it gets `class="interactive"`; without it, clicks pass through the HUD to the game:

<!-- test/fixtures/docs/port_after/ui.html -->
```html
<!-- … -->
<div id="score">Score: 0</div>
<div id="gameover" class="interactive">
  <h1>Game Over</h1>
  <p id="final">Score: 0</p>
  <p>Press R or click to restart</p>
</div>
```

## Checking the port

```
$ draum check
3D Endless Runner · 4 files · main scenes/main.scene.js · 60 ticks/s · view 1280×720
scenes (each made once, nothing run):
  ok     scenes/main.scene.js  3 nodes
input: left, right, jump, restart
ran 2.00 s of scenes/main.scene.js with no input: no errors, 0 warnings
repeatable: yes (120 ticks, run in one go and in 7-tick steps with draws and pauses between)

ok
$ draum run --seconds 4 --hold right@0-1
3D Endless Runner · scenes/main.scene.js · seed 1 · 4.00 s (240 ticks) in 0.06 s
input: right held 0–1 s
nodes at 4.00 s:
  Main/Runner  Runner: Node3D  at (0, 0, 0)  · currentLane=2 targetX=2.5 velocityY=0 isJumping=false speed=17 score=40 spawnTimer=0.4 gameOver=false obstacles=[{"object":"Mesh"},{"object":"Mesh"},{"object":"Mesh"}] player={"object":"Mesh"} scoreEl=HTMLDivElement gameOverEl=HTMLDivElement finalEl=HTMLParagraphElement playerBox=Box3 obstacleBox=Box3
ui: #score "Score: 39"
camera: raw PerspectiveCamera in Main/Runner at (0, 5, 10)
lights: 2 raw lights (the default light rig is off)
…
$ draum see --at 1
3D Endless Runner · scenes/main.scene.js · seed 1
input: none
frame at 1 s → .draum/shots/see-20261206-181651.png (1280×720)
ui: #score "Score: 9"
render: 5 draw calls, 50 triangles; frame cost at 1280×720: 2.10 ms (prepareRender 0.02, render CPU 0.24, GPU wait 1.84), the last frame drawn again 5 times
```

Holding `right` sent the keydown of `ArrowRight`, and the listener moved the runner to lane 2.

## A first playtest

A first playtest checks the controls the page had. Actions press the keys the listener reads:

```js
// test/fixtures/docs/port_after/playtests/main.test.js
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
// …
```

The fixture has three more: a jump that lands, a game over and a click on the panel that starts over
(`t.click('#gameover')`), and a `t.drive` bot that changes lanes and survives 30 s:

```
playtests/main.test.js
  ✓ left and right switch lanes and stop at the edges  (game time 1.60 s, 49 ms)
  ✓ a jump goes up and lands back on the ground  (game time 1.20 s, 50 ms)
  ✓ standing still ends the game, and a click starts over  (game time 6.08 s, 172 ms)
      log (1):
           5.88 s  game over with score 58
      shot: .draum/shots/main-game-over-20261206-181652.png
  ✓ a bot that changes lanes survives 30 s  (game time 30.00 s, 143 ms)
  …
time: 1.08 s, each test in a fresh page

4 passed
```

## Afterwards: nodes worth moving to

The port works as it is. These nodes are worth moving to one at a time, each with its gain:

- **Input actions.** Read `Input.isActionJustPressed('left')` instead of `e.code`: gamepads work from game.js
  bindings (`pad:lx-`), the keys change in one place, on-screen `data-action` buttons press the same actions, and
  `run` reports what was held.
- **Camera3D.** A `Camera3D` in the scene file, or a script that extends it, is placed in the studio's scene editor,
  shows in `tree` and `inspect` by name, and switches with `current` (nodes.md, "Cameras").
- **Physics bodies.** A `CharacterBody3D` for the runner and `Area3D` obstacles replace the `Box3` checks with
  collisions and `bodyEntered` signals, and give slopes, steps and moving platforms (physics.md).
- **Sub-scenes, signals and groups.** An obstacle scene instanced with `instantiate()` is editable in the studio and
  named in `tree`; a `hit` signal and an `obstacle` group replace the array the script keeps (scripts.md).
- **The HUD through `tree.ui`.** `tree.ui.set('#score', …)` only touches the page when the text changes.
