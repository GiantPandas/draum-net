# Scripts and the tree

This covers script classes: their fields, hooks and the tick, the tree's API (`this.tree`), signals and groups, timers
and `this.after`, pausing, what each thing a script starts belongs to (lifetimes), reserved field names, module state
and errors. Scene files are in scenes.md, the node types in nodes.md and physics.md, input in input.md and the HUD in
hud-and-sound.md. Plain three.js code inside scripts is in threejs-style.md.

Contents: A script · Fields · Hooks and the tick · The tree · Signals and groups · Timers · Pausing · Lifetimes ·
Reserved names · Module state · Errors

## A script

A script is a class that extends a node type. Its class fields are its settings: scenes set them as props, the
studio's inspector shows and edits them, and `draum run` prints them.

```js
// scripts/player.js
import { CharacterBody3D, Input } from 'draum';

export class Player extends CharacterBody3D {
  speed = 6;
  jumpSpeed = 7.5;
  coins = 0;

  ready() {                     // each time it enters the tree, after its children are ready
    this.model = this.$('Model');          // a child by name (or path 'Body/Arm'); throws listing the children if none
  }

  physicsProcess(dt) {          // every tick, before physics steps
    const dir = Input.getVector('left', 'right', 'forward', 'back');
    this.velocity.x = dir.x * this.speed;
    this.velocity.z = dir.y * this.speed;
    if (this.isOnFloor()) this.velocity.y = Input.isActionJustPressed('jump') ? this.jumpSpeed : 0;
    else this.velocity.y += this.tree.gravity * dt;
    this.moveAndSlide();
  }

  process(dt) {}                // every tick, after physics (visuals, cameras, timers of your own)
  exitTree() {}                 // when it leaves the tree (queueFree, removeChild, a move to another parent, scene change)
}
```

Give each script one behaviour, and extend the node type that fits it: a CharacterBody3D for something that walks, an
Area3D for a pickup, a Camera3D for a camera, a Node3D for a manager.

## Fields

- Fields are set after the constructor runs, so read them in `ready()`, not in a constructor.
- Fields starting with `_` are private: the inspector and `run` leave them out. Built-in nodes keep their own state in
  `_` names, so give your script's fields plain names.
- Class fields named `position`, `rotation`, `scale` or `groups` work as the same props do
  (`position = [0, 2, 0]`, `groups = ['enemy']`), and a hook written as a field that holds a function
  (`process = (dt) => …`) runs.
- Tunable numbers belong in fields (`speed = 6`), so a scene sets them per instance and the person can change them in
  the inspector while the game runs.

Built-in fields take effect when they change while the game runs:

- a character's `velocity stepHeight floorMaxAngle floorSnapLength upDirection platformOnLeave`, and every body's
  `layer mask friction bounce`;
- every RigidBody3D field (`mass gravityScale linearDamp angularDamp lockRotation ccd canSleep contactMonitor`) and
  every CollisionShape3D field (`shape size radius height fit disabled`), from the next physics step;
- a mesh's `mesh material shadows shader params`, a light's fields (`color energy shadows target direction`…), a
  Camera3D's `fov near far current`;
- WorldEnvironment's `ambientColor ambientEnergy groundColor environment environmentIntensity exposure`;
- an Asset's `src`, `params` and `shadows` (assets.md says when the new model arrives).

Read only when the node enters the tree, so set them in props or as class fields: WorldEnvironment's `background` and
`fog`, an Asset's and a MultiMesh3D's `materials`, and a MultiMesh3D's `count`.

## Hooks and the tick

Hooks run on a fixed tick (60 per second unless `game.tickRate` says otherwise). Each tick: input is read, then every
`physicsProcess(dt)`, then the physics step and its signals, then every `process(dt)`, then built-in updates (Timer
nodes, animations), then timers and animation frames, then nodes freed with `queueFree()` leave, then a pending scene
change happens.

- `ready()` runs when the node enters the tree, after its children's. A node moved to another parent within one tick
  does not run it again; one taken out and added back in a later tick does ("Lifetimes"). A node added with
  `addChild` is ready before `addChild` returns.
- `exitTree()` runs when it leaves: freed, removed, moved to another parent, or its scene changed.
- `ready()` may be async (`async ready() { const data = await (await fetch('data/level.json')).json(); … }`). Ticks
  do not wait for it, except for its loads: the fetches and loader loads it awaits finish before the first tick. A
  timer it awaits runs on game time.
- `process`, `physicsProcess` and `exitTree` should stay synchronous: ticks do not wait for an async one, so code after
  its first await runs between ticks. `check` and `run` warn on an async one with its line, a method or a field
  (`process = async (dt) => …`) (the fixture is `habits/async_hooks`):
  `warning  scripts/hooks.js:5:3  async-hook: ticks do not wait for it: …`.

## The tree

Every node has `this.tree`, the running game:

- `tree.find(name)`, `tree.getNodesInGroup(g)`, `tree.getFirstNodeInGroup(g)`; on a node, `this.$(path)` (throws
  listing the children), `getNodeOrNull(path)`, `findChild(name)`, `getParent()`, `getChildren()`.
- `tree.after(seconds, fn)` and `this.after(seconds, fn)`: see "Timers".
- `tree.random`: `randf() randfRange(a, b) randiRange(a, b) randi() pick(list) chance(p) shuffle(list)`. It follows
  `--seed`. `Math.random()` in game code is the same stream.
- `tree.time`, `tree.tick`, `tree.dt`, `tree.gravity`, `tree.paused` (see "Pausing").
- `tree.changeScene(path or scene)`, `tree.reloadCurrentScene()` (scenes.md).
- `tree.quit(result)` ends the run with a result ('won', 'died'…). No tick runs after it, so pending timers never
  fire. Headless runs report the result, the studio shows it and waits for Restart, and a build freezes on its last
  frame, so show your own end screen first (the starter shows `#win`). For a death the player retries, use
  `tree.reloadCurrentScene()`.
- `tree.playSound(name, { at, volume, pitch })` and `tree.ui` (hud-and-sound.md).
- `tree.physics.raycast` and `overlapSphere` (physics.md).
- `tree.camera`, the camera that draws (nodes.md), and `tree.canvas`, the canvas the game draws in.
- `tree.scene`, the one THREE.Scene; prefer `this.add(object)` on a node (threejs-style.md).
- `print(…)` (from 'draum') or `tree.print(…)`: shows in `run` output, playtest logs and the studio's console.
  `console.log`, `info` and `warn` show in the same places.

## Signals and groups

- `this.on(signal, fn)` connects and returns a function that disconnects; `once(signal, fn)`, `off(signal, fn)`,
  `emit(signal, …args)`. Custom signals need no declaration. Handlers run in the order they connected.
- Built-in signals: bodies and areas `bodyEntered bodyExited areaEntered areaExited` (physics.md), Timer `timeout`,
  Asset `animationFinished`.
- Groups: `groups: ['coin']` as a prop, `addToGroup(g) removeFromGroup(g) inGroup(g)`, `tree.getNodesInGroup(g)`.
- Talk across the tree with signals and groups rather than long paths: a coin emits `collected`, a HUD manager
  connects to it; enemies are in the group `enemy`, and a bomb asks `tree.getNodesInGroup('enemy')`.

## Timers

Everything here runs on game time, so runs repeat tick for tick:

- `this.after(seconds, fn)`: once, later, unless this node has left the tree by then. Returns a cancel function. Use it
  for delays tied to a node (a flash after a hit, a respawn).
- `tree.after(seconds, fn)`: once, later; it belongs to the scene, so it fires even if the node that set it was freed,
  and a scene change cancels it. Returns a cancel function.
- A `Timer` node (`waitTime oneShot autostart`, signal `timeout`) for repeating ones the scene shows.
- `setTimeout`, `setInterval`, `requestAnimationFrame` and their clear functions work as in a browser, on game time:
  a setTimeout(fn, 1000) set at tick 0 runs at game time 1.000, an interval fires at most once per tick, and an
  animation frame runs once per tick. `requestIdleCallback` is a timeout of 0.
- `performance.now()`, `Date.now()`, `new Date()`, THREE.Clock and THREE.Timer read game time. Date starts at
  2026-01-01 00:00 UTC at tick 0.
- A loop that waits on the clock (`while (performance.now() - t0 < 100) {}`) never ends, because game time moves
  only between ticks. `check` fails on it (`busy-wait`), and at runtime it throws after 100000 reads in one tick:
  `performance.now() is game time and does not move inside a tick, so this loop never ends. Wait with
  this.after(seconds, fn), setTimeout or a Timer node`.
- `setTimeout('code', …)` with a string is a TypeError; pass a function.

## Pausing

`tree.paused = true` stops every node whose `processMode` is 'pausable', or 'inherit' (the default) under a parent
that pauses; physics stands still. Nodes with `processMode: 'always'` keep processing. A timer, interval or animation
frame counts down only while its node would process: while the tree is paused, those of nodes with processMode
'always' keep running and all others wait. tree.after follows the same rule, and so do Timer nodes. The studio's own
pause (its pause button) freezes everything.

The script that unpauses must have `processMode: 'always'`, because while the tree is paused the others do not run:

```js
export class PauseMenu extends Node3D {
  processMode = 'always';
  process() {
    if (Input.isActionJustPressed('pause')) {
      this.tree.paused = !this.tree.paused;
      this.tree.ui.show('#paused', this.tree.paused);
    }
  }
}
```

A pause set in `process()` holds timers from the next tick on.

## Lifetimes

What a script starts belongs to the node whose code started it (its hook, timer callback, listener or signal handler):

- Repeating things belong to the node and stop when it leaves the tree: `setInterval`, `requestAnimationFrame`
  loops, event listeners (`addEventListener` on window, document, the canvas or HUD elements) and signal connections.
  A node moved to another parent within one tick keeps them.
- A node moved to another parent within one tick (`other.addChild(node)`) keeps everything, and its `ready()` does
  not run again. Taken out and added back in a later tick, it has lost its listeners, intervals and connections, and
  `ready()` runs again and makes them. The objects it added with `this.add` are still there, so make those once:
  `if (!this.box) { this.box = new THREE.Mesh(geo, mat); this.add(this.box); }` (the fixture is `docs/reparent`).
- One-shots belong to the scene: `setTimeout` and `tree.after` fire even if their node was freed, and a scene change
  or reload cancels them. So `player.queueFree(); setTimeout(() => this.tree.reloadCurrentScene(), 1000)` restarts the
  level a second after the death.
- `this.after(seconds, fn)` is a one-shot that belongs to its node: it does not run once the node has left.
- Three.js objects added with `this.add(object)` are children of the node and go with it. Objects added to
  `tree.scene` itself and elements added to `document.body` go at the next scene change.
- Autoloads, and nodes under them, keep everything until the tree ends.
- Code at a module's top level runs before the game starts: its listeners and page elements stay for the page's life.

A callback whose node has left says so when it throws: `TypeError: Cannot read properties of null (reading
'reloadCurrentScene')` in `a setTimeout set at scripts/death.js:9:5 by Player, which left the tree at 0.250 s;
this.after(seconds, fn) is cancelled when its node leaves`.

`run` and `tree` count what was cleaned up: `cleaned up: 1 signal connection when their nodes left`.

## Reserved names

A script field (a class field, or a props key that is not a prop of the node type) named like a member of three's
Object3D, of Node3D or of the node's built-in type would replace what three.js and the engine keep there, and the node
breaks. It is an error at the field's line, in check and when the node is made (in a scene, with `new`, or as an
autoload), and the build refuses it:

```
  error  scripts/coin.js:5:3  reserved-field: Coin's field "id" is the Object3D id the engine and three.js use; rename it (coinId)
  error  scripts/coin.js:8:3  reserved-field: Coin's field "tree" is the Node3D tree the engine uses; rename it (coinTree)
  error  scenes/main.scene.js:13:80  reserved-field: MeshInstance3D takes no prop "castShadow": it is the Object3D castShadow the engine and three.js use. Leave it out, or use a prop of MeshInstance3D's
```

Among them: `id`, `uuid`, `type`, `parent`, `children`, `up`, `matrix`, `layers`, `userData` and `tree`. The
error suggests a name with the class's prefix (`coinId`). The props every node takes (`name`, `position`, `visible`…)
stay legal.

## Module state

Variables at a module's top level (`let score = 0`) last as long as the page: reloadCurrentScene, changeScene and
t.start() keep them. Each run, playtest test and replay, and the studio's Restart, start a fresh page. Keep game state
on a node (a field) or an autoload. `check` lists a hook that changes module state as info (`module-state`).
Constants and caches at the top level (geometries, materials, config) are fine.

## Errors

An error in a hook, a timer callback, a listener or a signal handler does not stop the game: each distinct error is
reported once with its count, file and line, the node and what ran (`in process`, `in a setTimeout set at
scripts/x.js:12:5 by Probe`, `in a keydown listener added at …`, `in a bodyEntered handler connected at …`). Fix every
one; they usually mean a node or field name is wrong.

```
errors (1):
  scripts/coin.js:15:29  ReferenceError: spin is not defined  (Main/Coin1, in process)  ×180 from 0.00 s
```

An async hook, timer callback, listener or signal handler that throws after its first await is the game's error too,
with `(after an await)` at the end of what ran, and it fails a playtest like a throw before the await:

```
  scripts/asy.js:8:11  process broke after an await  (Main/Asy, in process (after an await))  at 0.18 s
  scripts/asy.js:20:13  interval rejected  (Main/Asy, in a setInterval set at scripts/asy.js:18:5 by Asy (after an await))  at 0.52 s
```

A promise the game starts and never returns from one of these (a bare `fetch(url).then(…)` whose callback throws) is
not tied to a node: it shows as a `page error:` line under `console errors:` (and under a playtest) and does not fail
the test. Await it in an async `ready()`, or return it from the hook, to make its error the game's.
