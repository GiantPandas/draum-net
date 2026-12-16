# Scenes and game.js

This covers game.js (the header, actions, sounds and autoloads) and scene files: `node()` trees, props, sub-scenes
you instance, scenes made from code, and changing scenes. Scripts, hooks and the tree's API are in scripts.md; the
node types and their props are in nodes.md and physics.md; input bindings are in input.md.

Contents: game.js · Scenes · Props · Sub-scenes · Scenes the studio can edit · Spawning from a script · Changing
scenes

## game.js

```js
// game.js
import { GameState } from './scripts/game_state.js';

export const game = {               // a plain literal: tools read it without running the file
  format: 1,
  name: 'Chest Run',
  main: 'scenes/level1.scene.js',   // the scene the game starts in
  seed: 1,                          // the random seed (runs are repeatable)
  view: [1280, 720],                // the game's size in pixels; the page scales it to fit
  tickRate: 60,                     // optional: fixed ticks per second
  gravity: -9.81,                   // optional
};

export const input = {              // actions → bindings; scripts read actions with Input
  left: ['KeyA', 'ArrowLeft', 'pad:lx-'],
  right: ['KeyD', 'ArrowRight', 'pad:lx+'],
  forward: ['KeyW', 'ArrowUp', 'pad:ly-'],
  back: ['KeyS', 'ArrowDown', 'pad:ly+'],
  jump: ['Space', 'pad:a'],
  fire: ['mouse:left', 'KeyJ'],
};

export const sounds = {             // ZzFX parameter lists, or files in the game folder ('sfx/door.ogg')
  coin: [1.4, , 1046, , 0.03, 0.18, 1, 1.4, , , 520, 0.05],
};

export const autoload = { GameState };   // optional: node classes or scenes, made under tree.root at every start,
                                         // named by their key, kept across scene changes: this.tree.find('GameState')
```

`game` is required; `input`, `sounds` and `autoload` are optional. The bindings are in input.md and the sounds in
hud-and-sound.md.

An autoload is made at every start, before the main scene, and stays while scenes change. What it starts (timers,
intervals, listeners, page elements, HUD changes) lasts as long as the tree, so it is the place for state that
outlives a level: a score, the best time, settings. A new start (a playtest's `t.start()`, a new run) makes it again.

## Scenes

A scene file is `scenes/<name>.scene.js` and its default export is a `node(type, props, children)` tree:

```js
// scenes/level1.scene.js
import { node, Node3D, Asset, StaticBody3D, CollisionShape3D, MeshInstance3D, DirectionalLight3D, WorldEnvironment } from 'draum';
import { Player } from '../scripts/player.js';
import coin from './coin.scene.js';

export default node(Node3D, { name: 'Level1' }, [
  node(WorldEnvironment, { background: ['#8ec5f0', '#e8f2fa'] }),
  node(DirectionalLight3D, {}),
  node(StaticBody3D, { name: 'Ground', position: [0, -0.5, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [40, 1, 40] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [40, 1, 40] }, material: { color: '#6f9e5a', roughness: 0.9 } }),
  ]),
  node(Player, { name: 'Player', position: [0, 1, 0], speed: 7 }, [
    node(CollisionShape3D, { shape: 'capsule', radius: 0.4, height: 1.8 }),
    // the body's origin is the capsule's centre, and the model stands on its own y = 0: move it down half the capsule
    node(Asset, { name: 'Model', src: 'assets/knight.asset.js', position: [0, -0.9, 0] }),
  ]),
  node(coin, { name: 'Coin1', position: [3, 1, 0] }),     // another scene, instanced with its props overridden
]);
```

`type` is a node class (built in, or a script that extends one) or another scene. Plain three.js objects can be
children too (`new THREE.Mesh(…)`); each instance of the scene gets its own clone.

## Props

- Every node takes `name`, `position` and `rotation` (radians, XYZ) as `[x, y, z]`, `scale` (a number or
  `[x, y, z]`), `visible`, `groups: ['coin']` and `processMode`. Then the fields of its type (nodes.md) and of its
  script (its class fields).
- A prop the node does not have is an error at the `node()` call's file and line, listing the fields it does have.
  So is a prop named like a member of three's Object3D or of Node3D that is not a prop (`id`, `type`, `userData`,
  `castShadow`…): see "Reserved names" in scripts.md.
- Points and vectors are written as `[x, y, z]`, `{ x, y, z }` or a THREE.Vector3, in props and wherever the engine
  takes a point: `globalPosition = [0, 2, 0]`, `lookAt([0, 0, 0])`, `velocity = [0, 5, 0]`, impulses, raycasts,
  `playSound(name, { at })`. At runtime they are THREE.Vector3s: `this.position.x`, `this.velocity.y += 1`.
- Plain arrays and objects given as props are copied into each instance: a script that changes its own
  (`this.waypoints.push(p)`, `this.size[1] = 2`) changes no other instance's and not the scene's, so the next start
  begins from the scene's values again. Three.js objects, class instances, functions, typed arrays and frozen objects
  (`Object.freeze(…)`) are passed as they are, and so are values a script gives to `instantiate()`.
- Name the nodes other code looks for. Names need not be unique; `tree.find('Player')` returns the first.

## Sub-scenes

`node(coin, { name: 'Coin1', position })` instances another scene. Its props override the props of that scene's root,
except `groups`, which are added to the root's. Children given as a third argument are added after the scene's own.

To change the scene's own children (a different size, fewer children), export a function from the scene module that
returns the tree, and call it:

```js
// scenes/arena.scene.js
export function arena({ enemies = 200 } = {}) { return node(Node3D, { name: 'Arena' }, [/* … */]); }
export default arena();

// scenes/big.scene.js
import { arena } from './arena.scene.js';
export default arena({ enemies: 5000 });
```

## Scenes the studio can edit

The studio's scene editor changes a scene file in place, one prop or one `node()` call at a time. It can edit nodes
written as `node()` calls in a children list. Nodes made in a loop or a helper function show in its tree, but only code
changes them, and in a scene whose default export is not a `node(…)` call (`export default arena()`) it can change
none. Write a hand-made level as `export default node(…)` with its hand-placed things (platforms, pickups, lights) as
one call each, so the person can move them too. Keep loops and the function form for what is generated.

## Spawning from a script

```js
import coinScene from '../scenes/coin.scene.js';

const c = coinScene.instantiate({ position: [x, 1, z] });   // props over the scene's
this.getParent().addChild(c);                               // it enters the tree now: its ready() runs in addChild
```

Remove a node with `node.queueFree()` (it leaves at the end of the tick). A node made with `new Enemy()` works too:
set its fields, then `addChild` it.

## Changing scenes

- `tree.changeScene('scenes/level2.scene.js')` switches at the end of the tick. It also takes a scene object you
  imported (`changeScene(level2)`).
- `tree.reloadCurrentScene()` makes the current scene again from a fresh instance, also one changed to as an object.
  The tick count goes on. With no scene to reload it is an error.
- The next scene is made first. When that throws, the current scene stays and the error says so:
  `changeScene("scenes/level2.scene.js") failed, so the current scene stays: <message>`.
- A scene file that did not import (a syntax error, a bad import) makes `changeScene` to it an error at the
  `changeScene` call, `the scene "<file>" did not load: <broken file:line>: <message>`, and the current scene stays.
  The run's `load errors:` block names the same file and line (the fixture is `docs/broken_scene`):

  ```
  load errors:
    the scene "scenes/level2.scene.js" did not load: scripts/broken.js:6:13: SyntaxError: Unexpected token ';'
  errors (1):
    scripts/go.js:6:37  the scene "scenes/level2.scene.js" did not load: scripts/broken.js:6:13: SyntaxError: Unexpected token ';'  (Main/Go, in this.after set at scripts/go.js:6:10 by Go)  at 0.20 s
  ```
- What the old scene started goes with it: its nodes' timers, listeners and signal connections, the one-shot timers,
  the objects its code added to `tree.scene`, the elements it added to the page, and the HUD goes back to ui.html.
  What autoloads started stays. The rules are in "Lifetimes" in scripts.md, and the HUD's in hud-and-sound.md.
- Module-level variables are not reset by a scene change (scripts.md, "Module state").
