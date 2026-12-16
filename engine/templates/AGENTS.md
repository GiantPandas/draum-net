## Games (draum)

draum is a game engine on three.js shaped like Godot: a game is a tree of nodes, scripts are classes that extend node
types, and scenes are trees of nodes that other scenes instance. Everything is plain JS files you edit with your
normal file tools. The `draum` CLI runs the game headless and tells you what happened, shows it to you as
screenshots, drives it with scripted input and runs playtests.

Each part below ends with `More: references/<topic>.md`, the topic's full reference. Read it with
`draum skill --ref <topic>` (`draum skill --ref scripts`): a game folder has no references/ folder.

### The style

The framework style is the recommended way to write a game. Nodes give you physics bodies and collisions, signals and
groups, Input actions (keys, mouse and gamepads bound in game.js, changed in one place), sub-scenes you reuse, the
studio's scene editor (which edits scene files), and `tree` and `inspect` output that names everything.

Plain three.js code is also supported inside scripts: raw THREE objects, window listeners, `setTimeout`,
`THREE.Clock`, loaders and `Math.random` all work, on game time and seeded, so runs still repeat. Both styles mix in
one game. Read references/threejs-style.md for that style, and references/porting.md to bring an existing three.js
project in.

### Working alongside the person

The person plays the same files live in the studio (`draum dev`) and pins notes for you there. They can also change
the files from the studio while you work: move nodes in its scene editor, edit scripts, add files. Those edits land
in the same files on disk. Read a file again before you edit it when time has passed since you last read it, and
keep changes you did not make.

### Quick start

`draum init <dir>` writes a starter game (a player, a level, coins, a HUD, a playtest) and this guide as AGENTS.md.
A complete game in the framework style, from the starter:

```js
// game.js
// The game: its header (a plain literal, read by tools without running it), input actions, sounds and autoloads.
export const game = {
  format: 1,
  name: 'Starter',
  main: 'scenes/main.scene.js',
  seed: 1,
  view: [1280, 720],
};

// Actions that scripts read: Input.isActionPressed('jump'). Bindings are KeyboardEvent.code values,
// mouse:left, and gamepad inputs like pad:a or pad:lx- (left stick left).
export const input = {
  left: ['KeyA', 'ArrowLeft', 'pad:lx-'],
  right: ['KeyD', 'ArrowRight', 'pad:lx+'],
  forward: ['KeyW', 'ArrowUp', 'pad:ly-'],
  back: ['KeyS', 'ArrowDown', 'pad:ly+'],
  jump: ['Space', 'pad:a'],
};

// ZzFX parameter lists (https://killedbyapixel.github.io/ZzFX/) or sound files in the game folder.
export const sounds = {
  coin: [1.4, , 1046, , 0.03, 0.18, 1, 1.4, , , 520, 0.05],
  jump: [0.8, , 280, 0.02, 0.06, 0.12, , 1.6, 12],
};
```

```js
// scenes/main.scene.js
import { node, Node3D, StaticBody3D, CollisionShape3D, MeshInstance3D, DirectionalLight3D, WorldEnvironment } from 'draum';
import { Player } from '../scripts/player.js';
import { FollowCamera } from '../scripts/follow_camera.js';
import coin from './coin.scene.js';

export default node(Node3D, { name: 'Main' }, [
  node(WorldEnvironment, { background: ['#8ec5f0', '#e8f2fa'], ambientEnergy: 0.6 }),
  node(DirectionalLight3D, { energy: 2.6 }),

  node(StaticBody3D, { name: 'Ground', position: [0, -0.5, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [20, 1, 20] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [20, 1, 20] }, material: { color: '#6f9e5a', roughness: 0.9 } }),
  ]),
  // …
  node(Player, { name: 'Player', position: [0, 1, 0] }, [
    node(CollisionShape3D, { shape: 'capsule', radius: 0.4, height: 1.6 }),
    node(MeshInstance3D, { mesh: { shape: 'capsule', radius: 0.4, height: 1.6 }, material: { color: '#4a7bd0', roughness: 0.5 } }),
  ]),

  node(coin, { name: 'Coin1', position: [3, 1, 0] }),
  // …
  node(FollowCamera, { name: 'Camera' }),
]);
```

```js
// scripts/player.js
import { CharacterBody3D, Input } from 'draum';

/** Moves on the ground plane with left/right/forward/back, jumps with jump. */
export class Player extends CharacterBody3D {
  speed = 6;
  jumpSpeed = 7.5;
  coins = 0;

  physicsProcess(dt) {
    const dir = Input.getVector('left', 'right', 'forward', 'back');
    this.velocity.x = dir.x * this.speed;
    this.velocity.z = dir.y * this.speed;
    if (this.isOnFloor()) {
      if (Input.isActionJustPressed('jump')) {
        this.velocity.y = this.jumpSpeed;
        this.tree.playSound('jump');
      }
    } else {
      this.velocity.y += this.tree.gravity * dt;
    }
    this.moveAndSlide();
    // fell off the world: back to the start
    if (this.position.y < -10) {
      this.position.set(0, 1, 0);
      this.velocity.set(0, 0, 0);
    }
  }

  collect() {
    this.coins++;
    this.tree.ui.set('#coins', this.coins);
    this.tree.playSound('coin', { at: this.globalPosition });
    if (this.tree.getNodesInGroup('coin').length === 0) {
      this.tree.ui.show('#win', true);
      this.tree.quit('all coins');
    }
  }
}
```

```js
// playtests/main.test.js
import { test } from 'draum/test';

test('holding right picks up the first coin', async (t) => {
  t.hold('right');
  await t.until(() => t.find('Player').coins === 1, { within: 3 });
});
// …
```

The starter also has the coin scene and its script (an Area3D that calls `collect()` on the player), the follow
camera, and ui.html. Then, in the game folder:

```
draum check                                   # every file, every scene, a 2 s run: ends "ok"
draum run --seconds 4 --hold right --press jump@2 --trace Player.position
draum see --at 0,1,2 --hold right             # screenshots; look at the image
draum playtest
draum dev                                     # the studio, for the person
```

### The files

```
game.js                  the header, input actions, sounds, autoloads
ui.html                  the HUD, drawn over the game (optional)
scenes/*.scene.js        scenes: `export default node(…)`
scripts/*.js             node classes with behaviour
assets/*.asset.js        3D models (skap assets)
shaders/*.shader.js      materials for meshes and asset parts, and screen effects
playtests/*.test.js      playtests
textures/*.png           images for material maps (any folder works)
game.feedback.md         the person's notes from the studio (read them with draum feedback)
.draum/                  what the CLI writes: traces, recordings, screenshots (and .draum/trash, files the studio deleted)
```

Only `game.js` and `ui.html` (both in the game folder itself) and the `.scene.js` / `.test.js` / `.asset.js` /
`.shader.js` suffixes are fixed; the folders are a habit.

### Good habits

- Run `draum check` after every change, and fix every error and warning it shows.
- Give each script one behaviour, and extend the node type that fits it (CharacterBody3D, Area3D, Camera3D, Node3D).
- Make a piece you use more than once (a coin, an enemy) a scene, and place it with `node(coin, { position: … })`.
- Put tunable numbers in class fields (`speed = 6`): scenes set them per instance and the inspector edits them.
- Read input as actions (`Input.isActionPressed('jump')`), and bind keys, mouse buttons and pads to them in game.js.
- Reach nodes with `this.$('Model')` and `this.tree.find('Player')`; talk across the tree with signals and groups.
- Name the nodes scripts and playtests look up, and give the HUD elements that matter ids: `run` prints both.
- Draw the game through a Camera3D; a camera that follows something moves in `process(dt)`.
- Keep the HUD in ui.html and change it with `tree.ui`; name sounds in game.js and play them by name.
- Tie a delay to a node with `this.after(seconds, fn)`, and take random numbers from `this.tree.random`.
- Move bodies in `physicsProcess(dt)`, and set every axis of a character's `velocity` every tick.
- Give every body a `CollisionShape3D` as a direct child, and a character exactly one.
- Keep game state on a node or an autoload: module-level variables survive `reloadCurrentScene()`.
- For a death the player retries, use `tree.reloadCurrentScene()`; show your own end screen before `tree.quit()`.
- Scale models to the game in metres (a door is 2 m tall), facing +Z.
- Write a playtest for each thing that must keep working, and run `draum playtest` after changes.

### How to work

1. Write or change files. `draum check`.
2. `draum run` with the input a player would give, and read the report: did the thing happen, when, where are the
   nodes, what does the HUD say, any errors? `draum tree` and `draum inspect` show the whole tree or one node at
   any moment.
3. `draum see` at the moments that matter and look at the images. Check what the player would see: the camera,
   scale, colours, the HUD.
4. Write a playtest for each thing that must keep working (the level can be finished, falling resets, the door opens)
   and run `draum playtest` after changes.
5. When the person is playing in the studio, read `draum feedback` and close the notes you dealt with. If they are
   editing too, read files again before you change them.

Errors in a hook do not stop the game: each distinct error is reported once with its count, file and line. Fix every
one; they usually mean a node or field name is wrong.

### Scenes and game.js

game.js holds the header (a plain literal), input actions, sounds and autoloads. A scene file's default export is a
`node(type, props, children)` tree; a scene used inside another is a sub-scene, and `scene.instantiate(props)` makes
one from a script. `tree.changeScene(path)` and `tree.reloadCurrentScene()` switch scenes.
More: references/scenes.md

### Scripts and the tree

A script extends a node type; its class fields are its settings, and its hooks are `ready`, `physicsProcess(dt)`,
`process(dt)` and `exitTree`. Keep the last three synchronous: ticks do not wait for an async one. Reach nodes with
`this.$('Body/Arm')` (it throws, listing the children, when there is none) and `this.tree.find('Player')`; talk across
the tree with signals (`this.on('hit', fn)`, `this.emit('hit', 3)`) and groups (`groups: ['coin']`,
`tree.getNodesInGroup('coin')`). `this.after(seconds, fn)` does not run once its node has left; a `Timer` node
repeats. Listeners, intervals and signal connections go when their node leaves; `setTimeout` goes at a scene change.
More: references/scripts.md

### Nodes, meshes, cameras and lights

MeshInstance3D takes a literal mesh and material (`{ shape: 'box', size: [1, 2, 1] }`, `{ color: '#c0a060' }`) or
three.js objects. The camera that draws is `tree.camera`, else the first camera in the tree. A Camera3D that enters
while `tree.camera` is unset makes itself `tree.camera`, so it takes over from raw cameras. A raw camera draws when the
tree has no Camera3D, when a script sets `tree.camera` to it, or when the camera that draws is freed, removed or set
`current = false` (the first camera left in tree order draws). A scene with no light gets a default light rig.
More: references/nodes.md

### Physics

StaticBody3D, AnimatableBody3D, RigidBody3D, CharacterBody3D with `moveAndSlide()`, Area3D triggers, collision
shapes, layers and masks, moving platforms, raycasts (`tree.physics.raycast`) and overlap queries. `moveAndSlide()`
stops at a RigidBody3D and does not push it: the reference has a snippet that pushes what `getSlideCollision(i)` ran
into. An area reports every body it overlaps, ground included, so put the player on a layer nothing else uses
(`layer: 4`) and give its pickups `mask: 4`.
More: references/physics.md

### Input

game.js binds actions to keys, mouse buttons and gamepads; scripts read `Input.isActionPressed('jump')`,
`Input.getAxis('left', 'right')` and `Input.getVector(…)`. A misspelt action reads 0 and `check` warns.
More: references/input.md

### HUD and sound

ui.html is HTML over the game; scripts change it with `tree.ui.set('#coins', 3)`, `tree.ui.show('#win', true)` and
`tree.ui.style(…)`. A scene change puts it back as ui.html has it. `data-action` elements are on-screen buttons.
Sounds are ZzFX lists or files, played with `tree.playSound` or an AudioStreamPlayer3D.
More: references/hud-and-sound.md

### Many things

Thousands of copies of one asset (a crowd, bullets, grass) go in one MultiMesh3D, moved through its typed arrays,
with SpatialGrid for neighbours.
More: references/many-things.md

### Shaders

`shaders/<name>.shader.js`: a material for a mesh or an asset's parts (`shader: 'shaders/water.shader.js'` on a
MeshInstance3D), or a screen effect drawn by a ScreenEffect node. A broken shader draws as a magenta checker and the
run says why with its line; `draum check shaders/water.shader.js` checks one in full. Animate a shader with `time` or
`update()`, not by changing params every tick.
More: references/shaders.md

### Assets in a game

`node(Asset, { src: 'assets/chest.asset.js', params: { width: 1.2 } })` shows a skap model, with clips through
`play('open')`. Assets load before the game starts, once per set of params, so name every variant in a `node()` call
at a file's top level. glTF files load with three's loaders.
More: references/assets.md

### Playtests

`playtests/*.test.js` with `test(name, async (t) => …)`: `t.hold`, `t.press`, `t.drive`, `t.key`, `t.click`,
`await t.wait(s)`, `await t.until(fn)`, `t.find(name)`, `t.expect(v).toBe(…)`, `t.shot()`. Each test starts fresh, in
a page of its own; a failure prints the nodes and a trace to replay.
More: references/playtests.md

### The CLI

`check`, `run`, `see`, `tree`, `inspect`, `playtest`, `feedback`, `dev`, `build`, `init`, `skap` and `skill`, with
the input flags (`--hold right@1-3`, `--press jump@2`, `--press key:KeyR@1`, `--press click:#start@0.5`), trace
expressions, replays, the habits block and the repeatable line, each with real output.
More: references/cli.md

### Plain three.js style

A plain-style script is a Node3D class whose `ready()` builds raw THREE objects and adds them with `this.add(obj)`,
and whose `process(dt)` runs the per-frame code. The engine owns the renderer, the scene, the canvas
(`this.tree.canvas`) and the loop, so a script makes none of them. The reference has what each plain habit does here
(timers, clocks, listeners, raw cameras, loaders, the DOM, module state), the habit rules `check` reports, how to
drive and test plain code, and a worked example in full.
More: references/threejs-style.md

### Porting a three.js page

Delete the page's renderer, `new Scene()`, resize handler and `animate()` loop: the engine has them. The loop's body
goes in `process(dt)` of one script class, `scene.add` becomes `this.add`, top-level state becomes class fields, and
controls take `this.tree.canvas` where the page passed `renderer.domElement`. Listeners, `Math.random` and loaders
stay. The reference has the mapping table, the steps, a worked port side by side, and the nodes worth moving to
afterwards.
More: references/porting.md

### What keeps runs repeatable

The same seed and the same input give the same run, tick for tick: that is what lets `run`, `see` and playtests
reproduce what the person saw. Time, timers, `Math.random`, input events and loads from the game folder are all on
the game's clock already. What the harness does not absorb, with what to use instead (`check` warns on all but the
last):

- `crypto.getRandomValues` and `crypto.randomUUID`: use `Math.random()` or `this.tree.random`.
- Remote URLs: headless runs reach only the game folder, so copy the file in.
- Workers (and DRACO, which decodes in one), WebSocket messages and XMLHttpRequest: they answer on real time. Use
  `fetch` and plain .glb files; keep a multiplayer game's rules testable without the socket.
- Raw `<img>` loads: use `await new THREE.TextureLoader().loadAsync(url)`.
- `import()` during the run: import at the top of the file.
- Touch events are not recorded: listen to pointer events, which are.
- Typing into a text field in ui.html is not recorded: use actions for game input.
- Reading gamepads directly (`navigator.getGamepads()`): bind `pad:` inputs to actions in game.js and read Input.
- CSS transitions and animations in ui.html: they run on real time; set styles from `process` when they must follow
  the game.

`check` prints `repeatable: yes` when two runs from the start agree tick for tick.

### Imports

A game may import `draum`, `draum/test`, `three`, `three/addons/…`, `skap/runtime`, `skap/kit`, `three-mesh-bvh`,
`three-bvh-csg`, `manifold-3d`, `@dimforge/rapier3d-compat` (the world is `tree.physics.world`),
`@three.ez/instanced-mesh`, `zzfx`, and the game's own files by relative path.

## 3D assets (skap)

Models are skap assets: `assets/<name>.asset.js` files, plain three.js modules with a literal header, params and a
build function, at real size in metres. The `draum skap` commands render, check, animate and export them
(`draum skap render assets/chest.asset.js --views front,iso`), and `draum check` checks every asset a game uses.
More: references/skap.md

Print any reference with `draum skill --ref <name>` (`draum skill --ref scripts`, or
`draum skill --ref references/scripts.md` as this file names it).
