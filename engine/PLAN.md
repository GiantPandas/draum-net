# draum: plan

A game engine on three.js, made for AI agents first. Agents already write three.js and JavaScript well, so a game is a
folder of plain JS files the agent edits with the file tools it already has. A CLI runs the game headless, shows it as
screenshots, drives it with scripted input, prints what happened and runs playtests. A dev page in the browser is for
the person: they play the game live as the files change, pause and step it, inspect nodes and pin notes the agent reads
back.

It is the sibling of [skap](../skap), the asset modeler: skap makes the `*.asset.js` files, draum puts them
in a game. Its name is Old Norse for "dream". It was first named idavoll, after Iðavöllr, the plain where the gods built
their forges and played tafl with golden pieces.

History: agreed with Anirban on 2026-12-05. He picked Godot's way of structuring a game (a tree of nodes, scripts that
extend node types, scenes instanced in scenes) over an entity-component-system, the name idavoll, Chest Run as the first
game, and asked that the engine handle large numbers of entities. On 2026-12-06 he renamed it draum, and dvalin skap,
because the old names were hard to say.

## A game is files

```
my-game/
  game.js                 the header, the input map, sounds, autoloads
  ui.html                 the HUD, an HTML overlay
  scenes/level1.scene.js  a scene: a tree of nodes
  scenes/player.scene.js  scenes are instanced in other scenes
  scripts/player.js       a script: a class that extends a node type
  assets/*.asset.js       skap assets
  playtests/*.test.js     playtests
  AGENTS.md
```

```js
// game.js
export const game = {
  format: 1,
  name: 'Chest Run',
  main: 'scenes/level1.scene.js',   // the first scene
  seed: 1,
  view: [1280, 720],
  gravity: -20,
};
export const input = {              // actions, each made from keys, mouse buttons and gamepad inputs
  left: ['KeyA', 'ArrowLeft', 'pad:left', 'pad:lx-'],
  right: ['KeyD', 'ArrowRight', 'pad:right', 'pad:lx+'],
  jump: ['Space', 'KeyW', 'pad:a'],
};
export const sounds = {             // ZzFX parameters (sounds written as code) or files beside the game
  coin: [1.2, , 1500, .01, .05, .2, 1, 1.8, , , 600, .05],
  music: 'sounds/theme.ogg',
};
```

The header is a plain literal, like an asset's, so tools read it without running the file.

## Nodes, scripts and scenes (Godot's model)

Every node is a three.js `Object3D`, so the node tree is the scene that renders. The node types carry Godot's names and
do Godot's jobs, with methods in camelCase:

| Node | Does |
| --- | --- |
| `Node3D` | a plain node: position, rotation, scale, children |
| `MeshInstance3D` | draws a three.js geometry with a material |
| `Asset` | a skap asset: params, clips through an AnimationMixer (`play('walk')`), status |
| `MultiMesh3D` | many copies of one asset in one draw call per material, for crowds (below) |
| `StaticBody3D`, `RigidBody3D`, `AnimatableBody3D` | Rapier bodies: fixed, dynamic, moved by code |
| `CharacterBody3D` | a body moved by `velocity` and `moveAndSlide()`, with `isOnFloor()`, `isOnWall()` |
| `Area3D` | a trigger: `bodyEntered`, `bodyExited`, `areaEntered` signals, `getOverlappingBodies()` |
| `CollisionShape3D` | `box`, `sphere`, `capsule`, `cylinder`, `convex`, `trimesh`; `fit: 'model'` sizes it to a sibling asset |
| `RayCast3D` | `isColliding()`, `getCollider()`, `getCollisionPoint()` |
| `Camera3D` | the current camera renders |
| `DirectionalLight3D`, `OmniLight3D`, `SpotLight3D`, `WorldEnvironment` | lights, sky, fog, ambient light |
| `Timer` | `timeout` after `waitTime`, counted in ticks |
| `AudioStreamPlayer3D` | a sound that follows its node |

A script is a class that extends a node type. `ready()` runs once when the node enters the tree, `physicsProcess(dt)`
and `process(dt)` every tick. Its fields are the node's data: the inspector shows them, traces read them, and a scene
can set them per instance (Godot's `@export`).

```js
// scripts/player.js
import { CharacterBody3D, Input } from 'draum';

export default class Player extends CharacterBody3D {
  speed = 5;
  coins = 0;

  ready() {
    this.$('pickup').on('bodyEntered', (body) => {
      if (body.inGroup('coin')) { this.coins++; body.queueFree(); this.tree.playSound('coin'); this.emit('coin'); }
    });
  }

  physicsProcess(dt) {
    this.velocity.x = Input.getAxis('left', 'right') * this.speed;
    if (this.isOnFloor() && Input.isActionJustPressed('jump')) this.velocity.y = 8;
    this.velocity.y += this.tree.gravity * dt;
    this.moveAndSlide();
    this.$('model').play(this.velocity.x ? 'walk' : 'idle');
  }
}
```

A scene is a tree of node descriptions made with `node(type, props, children)`. `type` is a node class (built in or a
script) or another scene, which is how scenes are instanced in scenes. Scenes are JS, so a level can place things in a
loop.

```js
// scenes/player.scene.js
import { node, Asset, CollisionShape3D, Area3D } from 'draum';
import Player from '../scripts/player.js';

export default node(Player, { name: 'player', groups: ['player'] }, [
  node(Asset, { name: 'model', src: 'assets/knight.asset.js', params: { armour: '#667' } }),
  node(CollisionShape3D, { shape: 'capsule', fit: 'model' }),
  node(Area3D, { name: 'pickup' }, [node(CollisionShape3D, { shape: 'sphere', radius: 0.6 })]),
]);

// scenes/level1.scene.js
export default node(Node3D, { name: 'level' }, [
  node(Player, { position: [0, 1, 0] }),                     // the player scene, placed
  ...[2, 4, 6].map((x) => node(Coin, { position: [x, 1.5, 0] })),
]);
```

- `this.$('pickup')` or `this.getNode('pickup/shape')` finds a node by path; paths go on into an asset's named parts.
- Signals: `on(name, fn)`, `emit(name, ...args)`; custom signals need no declaration.
- Groups: `groups: ['coin']`, `inGroup('coin')`, `this.tree.getNodesInGroup('coin')`.
- `this.tree` is the SceneTree: `changeScene()`, `paused`, `time`, `tick`, `random`, `find(name)`, `after(s, fn)`,
  `playSound()`, `ui`, `quit(result)`.
- Spawning at run time: `this.addChild(Coin.instantiate({ position: [x, 1, 0] }))`; `queueFree()` removes at the end
  of the tick.
- Autoloads: nodes named in game.js that stay across scene changes (a score, a music player).
- `print(...)` writes to the console and the trace.

## The tick and determinism

- Game logic and physics run on a fixed tick, 60 per second by default. Each tick: input, `physicsProcess`, the physics
  step and its signals, `process`, timers and animation, then frees. Unlike Godot, `process` also runs once per tick
  with a fixed `dt`, so logic put there out of habit still replays exactly.
- Headless runs do not wait for real time: 20 s of game is 1200 ticks, stepped as fast as they go.
- `this.tree.random` is a seeded generator (`randf`, `randfRange`, `randiRange`, `pick`), and inside the game page
  `Math.random` is replaced by it, so stray calls stay seeded.
- Physics is Rapier's deterministic build (`@dimforge/rapier3d-deterministic-compat`), which gives the same results
  on every platform, so a session recorded on a Mac replays the same on a Linux server. Bodies are created in tree
  order.
- Input is actions, recorded per tick. Game code reads actions only (`Input.isActionPressed`, `getAxis`, `getVector`);
  scripted input, playtests and recordings speak actions too. A recording is the list of action changes per tick, so
  it is small, and replays exactly.

## Physics

Rapier, through the node types above. Collision layers and masks (`layer`, `mask` bit fields) map to Rapier's collision
groups. `CharacterBody3D` uses Rapier's kinematic character controller (slopes, steps, snapping to the ground). Shapes
fitted to an asset come from the built mesh: a box or capsule from its bounds, a convex hull or a triangle mesh from its
geometry. `this.tree.physics.raycast(from, to)` for queries.

## skap assets

- An `Asset` node names an asset file and its params. Every asset that any scene description mentions is loaded with
  skap's `loadSafe` before the first tick, so adding one mid-game is synchronous and deterministic.
- An asset is built once per set of params and cloned per node (SkeletonUtils for skinned ones); its clips are baked
  once and their tracks renamed for each clone.
- `<asset>.params.json` (the values the person set in skap's viewer) is applied under the node's params, so the game
  builds what the person approved.
- `play('walk')`, `stop()`, `pose('open', t)`, `animationFinished` signal.
- Status: `ok`, `warn` or `broken`, shown by `check`, the run summary and the inspector. A broken asset is skap's red
  placeholder and the game keeps running.
- Saving an asset swaps it into the running game in the dev page, without restarting the scene.

## Many entities

- Nodes stay cheap: only nodes that define `physicsProcess` or `process` are called each tick, nodes that do not move
  skip matrix updates, and only moving bodies are synced from physics. A few thousand scripted nodes fit in a tick.
- `MultiMesh3D` (Godot's MultiMeshInstance3D) draws N copies of a skap asset with `@three.ez/instanced-mesh`: one
  draw call per material, per-instance frustum culling, BVH picking and skinning, so a horde can animate. Its data is in
  typed arrays (`positions`, `rotations`, `scales`, `colors`, and `clips` / `times` for skinned assets) that one script
  loops over. `SpatialGrid` answers neighbour queries. The target is 100k instances.
- `run` prints the cost: ms per tick in scripts and in physics, draw calls, triangles, node and instance counts. The
  inspector shows a MultiMesh3D as one node, and clicking picks one instance's data.

## Audio and UI

- Sounds are ZzFX parameter arrays (made as code, no audio files needed) or files. `this.tree.playSound('coin')`, or an
  `AudioStreamPlayer3D` for a sound that follows a node. Headless runs are silent, but every sound played is in the trace.
- The HUD is `ui.html`, an HTML overlay over the canvas. `this.tree.ui.set('#coins', 3)`. Elements with
  `data-action="start"` press that action when clicked, so menus are recorded like any other input. Screenshots are of
  the page, so the HUD is in them.

## The CLI (for the agent)

`draum <command> [game folder]` (the current folder by default). Output is a few lines of text with paths.

| Command | Does |
| --- | --- |
| `run --for 20 --hold right --press jump@1.2,3.4 --seed 1` | runs headless: ticks and wall time, signals and prints, how it ended, named nodes' final state, asset statuses, cost, errors with file and line; the full trace goes to `.draum/traces/`. `--trace player.position,player.coins --every 0.5` samples values; `--scene` starts elsewhere |
| `see --at 0,2,5,10` | screenshots at those times on one labelled PNG strip, with the same input flags; `--frames 12 --over 0-6`, `--camera` |
| `playtest [file or folder]` | runs playtests: pass or fail, the time it failed, the state then, and a screenshot of that frame |
| `check` | the header, input map, every scene and every asset's status, and 2 s of each scene for errors |
| `build` | a static site in `dist/` (Vite) |
| `dev` | the dev page; while it runs, CLI commands use its warm headless Chromium |
| `feedback` | the person's open notes; `--done 2 --reply "…"` closes one |
| `init` | a starter game and an `AGENTS.md` for agents, with skap's section in it |

`--replay <recording or note:3>` on `run` and `see` replays a recorded session.

```js
// playtests/reach-chest.test.js
import { test } from 'draum/test';

test('reaches the chest within 20 s holding right', async (t) => {
  await t.start('scenes/level1.scene.js', { seed: 1 });
  t.hold('right');
  t.drive((tree) => ({ jump: tree.find('player').gapAhead }));   // a bot: input from game state, every tick
  await t.until((tree) => tree.find('chest').opened, { within: 20 });
  t.expect(t.find('player').coins).toBeGreaterThan(2);
});
```

## The dev page (for the person)

`draum dev` → `http://localhost:3090`.

- The game, playable, in the middle. Saving a script or scene restarts the scene with the same seed; "replay to here"
  instead re-runs the recorded input under the new code up to the tick the person was at. Saving an asset swaps it in.
- Pause, step one tick, slow motion, restart, seed.
- The live node tree on the left; the inspector on the right: a node's fields (editable while playing), its body's
  velocity, its asset's status and params. Physics debug lines and a free camera.
- Notes: pin one on a node or a point. It goes into `game.feedback.md` with a screenshot and the recording up to that
  tick, so the agent sees the same moment with `draum see --replay note:3`.
- The console: prints, signals and errors with file and line.

## How it works

- One Node package with a `draum` bin, the same shape as skap. A small Fastify server serves the game folder as
  plain ES modules under a generation prefix (a new prefix re-imports every file) and the libraries from the engine's
  own install through an import map, so a game folder needs no package.json or npm install.
- One game page runs the game everywhere: headless Chromium (Playwright) for the CLI, an iframe in the dev page, and the
  static build. What the person plays is what the agent ran.
- WebGL runs on the GPU through Metal on macOS and SwiftShader elsewhere (`DRAUM_GL`), so it runs on a server with no
  GPU.
- The dev server advertises itself in `.draum/server.json`; the CLI then uses its warm Chromium.
- On loopback the server refuses other Host names (DNS rebinding) and only accepts writes that carry its own header.
  Off loopback (`--host 0.0.0.0`) it needs `DRAUM_PASSWORD` and will not start without it.
- Outputs go beside the game: `.draum/shots/`, `.draum/traces/`, `.draum/recordings/`, `dist/`.

## Stack

| Part | Library |
| --- | --- |
| 3D | `three` 0.187 and its addons |
| Physics | `@dimforge/rapier3d-deterministic-compat` 0.21 |
| Instancing | `@three.ez/instanced-mesh` 0.3 |
| Assets | `skap` (runtime and kit), with `three-bvh-csg`, `three-mesh-bvh`, `manifold-3d` for the assets' own imports |
| Sound | `zzfx` 1.4 |
| CLI | `commander`; `playwright` 1.65 |
| Server | Fastify 5, `@fastify/websocket`, `@fastify/static`, `@fastify/cookie`; `chokidar` |
| Dev page | Vite 8, React 19 |
| Build | Vite 8 |
| Checks | `acorn` (syntax errors with a line before anything runs) |
| Tests | Vitest, Playwright |

## v1 is done when

- The CLI has `run`, `see`, `playtest`, `check`, `build`, `dev`, `feedback` and `init`; the README and the agent guide
  cover them.
- Two runs with the same seed and input give the same trace, in headless Chromium.
- Chest Run, built by agents from the guide and the CLI, loads skap assets (the knight with walk and idle through a
  mixer, the chest's `open` clip, platforms with params), and its playtests pass.
- A horde example puts many instances of an asset on screen and reports its tick cost.
- The dev page plays the game with hot reload, pause and step, the inspector and notes.
- `build` makes a static site that plays.
- Tests pass, including end-to-end tests through headless Chromium.

## Not in v1

Multiplayer, WebGPU, editing a level by dragging nodes in the dev page, 2D sprite and tilemap tooling, navigation
meshes, save games, touch controls, and anything that needs changes in skap (colliders or sockets in the asset header,
LODs at run time, a static check the engine can call for a broken asset's file and line; `check` points at
`skap check` for now).
