# draum

A game engine on three.js, made for AI agents first and shaped like Godot. A game is a folder of plain JS files: a
tree of nodes, scripts that extend node types, scenes instanced in other scenes, signals and groups. An agent edits
those files with the tools it already has, and the `draum` CLI runs the game headless in Chromium and tells it what
happened, shows it as screenshots, drives it with scripted input and runs playtests. The studio in the browser is for
the person: they play the game live while the files change, pause and step it, inspect nodes and pin notes the agent
reads back. They can also join in on the same files: move nodes in a 3D scene editor, edit scripts in a code editor,
add and rename files. The CLI and the files stay the agent's way in; the studio is the person's view of the same
folder.

3D models are [skap](../skap) assets (`*.asset.js`), loaded natively: params at runtime, clips on an
AnimationMixer, and a placeholder when one is broken. Shaders are assets in the same style (`*.shader.js`: three.js
shader code with a literal header and a params schema in front): materials for meshes and asset parts, and screen
effects over the whole frame. A broken shader draws as a magenta checker with a warning, and the game goes on.

```
$ draum run --seconds 4 --hold right --press jump@2 --trace Player.position
Starter · scenes/main.scene.js · seed 1 · 4.00 s (240 ticks) in 0.07 s
input: right held 0+ s, jump pressed at 2 s
signals:
  Coin1.bodyEntered  ×1  at 0.35 s
sounds: coin ×1
nodes at 4.00 s:
  Main/Player  Player: CharacterBody3D  at (4.7, 0.82, 0)  vel (6, 0, 0)  on floor  · speed=6 jumpSpeed=7.5 coins=1
  Main/Coin2  Coin: Area3D  at (-3, 1, -2)
  Main/Coin3  Coin: Area3D  at (4, 2, -3)
  Main/Camera  FollowCamera: Camera3D  at (3.91, 6.75, 10)  · target="Player" offset=(0, 6, 10) smoothing=6
groups: coin 2
ui: #coins "1"
held at the end: right
trace:
  t    Player.position
  0    (0, 1, 0)
  0.5  (3, 0.82, 0)
  1    (6, 0.82, 0)
  1.5  (9, 0.82, 0)
  2    (12, 0.32, 0)
  2.5  (15, -2.25, 0)
  3    (18, -7.28, 0)
  3.5  (1.7, 0.82, 0)
  4    (4.7, 0.82, 0)
perf: 0.265 ms/tick (scripts 0.047, physics 0.218), slowest 43.70 ms at 0.02 s; 19 nodes, 5 bodies
trace file: .draum/traces/run-20261205-210635.json (events, samples, and a recording: draum run --replay <file>)
```

The player walked off the edge of the ground at 1.7 s, fell, and the script put it back at the start.

## Install

draum needs Node 20.19+ or 22.12+ (Vite 8 and chokidar 5 ask for these). On Node 20, npm warns that `cookie` and
`content-disposition`, which the server uses, ask for Node 22; they run on 20.19. draum depends on skap, which is
not on npm yet: it lives in-tree beside this `engine/` folder at `../skap`, where `package.json`
points — run `npm install && npm run build` there first, then `npm install` here.

```bash
git clone <this repo> draum && cd draum
npm install
npx playwright install chromium
npm run build
npm link            # puts `draum` on your PATH; or run node bin/draum.js
```

## Start a game

```bash
draum init my-game        # a starter: a player, a level, coins, a HUD, a playtest, and AGENTS.md
cd my-game
draum check
draum see --at 0,1,2 --hold right
draum dev                 # the studio, at http://127.0.0.1:3090
```

`AGENTS.md` is the overview for agents working in the folder: the style, a quick start, the file layout, good habits,
how to work, and one short part per topic that names the reference with the details. The framework style is
recommended; plain three.js code (raw objects, listeners, timers, loaders) is also supported, on game time and
seeded. In a game folder an agent prints a reference with `draum skill --ref <name>`.

## The draum skill

The same overview and references install as a skill for coding agents:

```
~/.claude/skills/draum/
  SKILL.md                 frontmatter, a version marker, and the overview (AGENTS.md)
  references/
    scenes.md scripts.md nodes.md physics.md input.md hud-and-sound.md many-things.md shaders.md
    assets.md playtests.md cli.md threejs-style.md porting.md skap.md
```

```bash
draum skill                       # print SKILL.md
draum skill --ref scripts         # print one reference (scripts, scripts.md or references/scripts.md)
draum skill --install             # write the skill to ~/.claude/skills/draum; --dir <path> for another folder
draum skill --check               # compare an installed skill with this draum's; exits 1 when stale or missing
```

`--install` writes only draum's own files, so files you add to the folder stay.

## A game

```js
// game.js
export const game = { format: 1, name: 'Chest Run', main: 'scenes/level1.scene.js', seed: 1, view: [1280, 720] };
export const input = { left: ['KeyA', 'ArrowLeft', 'pad:lx-'], right: ['KeyD', 'ArrowRight', 'pad:lx+'], jump: ['Space', 'pad:a'] };
export const sounds = { coin: [1.4, , 1046, , 0.03, 0.18, 1, 1.4, , , 520, 0.05] };   // ZzFX
```

```js
// scripts/player.js
import { CharacterBody3D, Input } from 'draum';

export class Player extends CharacterBody3D {
  speed = 6;

  physicsProcess(dt) {
    this.velocity.x = Input.getAxis('left', 'right') * this.speed;
    this.velocity.z = 0;
    if (this.isOnFloor()) this.velocity.y = Input.isActionJustPressed('jump') ? 7 : 0;
    else this.velocity.y += this.tree.gravity * dt;
    this.moveAndSlide();
  }
}
```

```js
// scenes/level1.scene.js
import { node, Node3D, Asset, StaticBody3D, CollisionShape3D, MeshInstance3D } from 'draum';
import { Player } from '../scripts/player.js';

export default node(Node3D, { name: 'Level1' }, [
  node(StaticBody3D, { name: 'Ground' }, [
    node(CollisionShape3D, { shape: 'box', size: [40, 1, 8] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [40, 1, 8] }, material: { color: '#6f9e5a' } }),
  ]),
  node(Player, { name: 'Player', position: [0, 2, 0] }, [
    node(CollisionShape3D, { shape: 'capsule', radius: 0.4, height: 1.8 }),
    node(Asset, { name: 'Model', src: 'assets/knight.asset.js', position: [0, -0.9, 0], params: { cloth: '#a03030' } }),
  ]),
]);
```

The nodes are Godot's, with camelCase names: `Node3D`, `MeshInstance3D`, `Camera3D`, the three lights,
`WorldEnvironment`, `Timer`, `StaticBody3D`, `RigidBody3D`, `CharacterBody3D`, `AnimatableBody3D`, `Area3D`,
`CollisionShape3D`, `RayCast3D`, `AudioStreamPlayer3D`, plus `Asset` (a skap model), `MultiMesh3D` (thousands of
copies of one asset, skinned ones included, in one node) and `ScreenEffect` (a screen shader over the frame). Physics
is Rapier's deterministic build. The HUD is HTML in `ui.html`. Sounds are ZzFX parameter lists or files. A material
shader draws a `MeshInstance3D` (`shader`, `params`) or an asset's parts (`materials`), as a ShaderMaterial of its own
or by extending the part's own lit material.

## Commands

| Command | |
|---|---|
| `draum check [game]` | checks every file (syntax with file and line, imports, the header), makes every scene once, gives every asset skap's status and every shader its own (built, compiled and drawn), loads the game and runs it 2 s to catch errors. Given a shader file (`draum check shaders/water.shader.js`), checks that shader in full: params, uniforms, programs, the scenes' uses, problems with their lines |
| `draum run [game]` | runs headless and reports errors, prints, signals, sounds, the notable nodes, the HUD text and the cost per tick; `--trace` samples values over time; `--frames` draws and times every frame; writes a trace file with a recording |
| `draum see [game]` | screenshots at game times, as one PNG or a strip with the times; `--camera` looks from elsewhere; ends with the frame's draw calls and cost. Given a shader file, draws that shader: a material on a sphere, plane, box, knot or asset (`--mesh`), a screen shader over a test scene, with `--params '{"speed": 2}'` |
| `draum tree [game]` | the node tree at a moment (`--at`, with the same input or `--replay`), each node with the file:line that made it |
| `draum inspect <node> [game]` | one node at a moment: transform, props, script fields, groups, signals, children |
| `draum playtest [paths]` | runs `*.test.js` playtests and reports each with its log, with file and line on failure and a recording to replay |
| `draum dev [game]` | the studio; while it runs, the other commands use its warm browser |
| `draum feedback [game]` | the person's notes from the studio; `--done n --reply …` closes one |
| `draum build [game]` | a static folder that plays from any web server |
| `draum init [dir]` | a starter game and AGENTS.md |
| `draum skap …` | skap's CLI, for the game's assets |
| `draum skill` | the draum skill: print SKILL.md or one reference (`--ref`), install it (`--install`), check an installed copy (`--check`) |

Scripted input: `--hold right` (the whole run), `--hold right@1-3`, `--hold 'forward*0.5'` (quoted, since `*` is a
shell glob), `--press jump@1.5`, `--press jump@1.5+0.4`, or `--replay <recording>`, which takes a note's recording as
`note:3` or a run's trace file.

A playtest:

```js
import { test } from 'draum/test';

test('holding right runs along the ground', async (t) => {
  t.hold('right');
  await t.until(() => t.find('Player').position.x > 15, { within: 3 });
  t.expect(t.find('Player').isOnFloor()).toBe(true);
});
```

## The studio

`draum dev` serves the studio at `http://127.0.0.1:3090`. The game runs in the middle, live, with the keyboard,
mouse and gamepads. Around it are the Scene tree and Files on the left, the Inspector and Notes on the right, and the
console underneath.

**Play** mode is for playing and looking:

- pause, step a tick or a tenth of a second, change the speed, restart, pick the scene;
- the node tree, and an inspector that shows a node's state and edits its fields while the game runs; Inspect picks a
  node (or one instance of a `MultiMesh3D`) by clicking it in the game;
- for a node drawn with a shader (a `MeshInstance3D` with `shader`, a `ScreenEffect`), a Shader section in the
  inspector: the file, its status and problems, and a control for each param (number, vector, checkbox, colour,
  select, text, or a pick of the game's images) that changes the running game and writes nothing;
- the physics shapes, and a free orbit camera;
- a console of prints, warnings, errors, signals, sounds and scene changes, where every `file:line` opens the file;
- Note: pin a note to the thing under the cursor at this moment. It is saved in `game.feedback.md` with a screenshot
  and the recording of the run up to that moment, so the agent can replay exactly what the person saw
  (`draum see --replay note:3`).

**Edit** mode holds a scene at its start and edits its file:

- select nodes in the view or the tree; move, rotate and scale them with gizmos (Q W E R, local or world, snapping);
- add nodes, instance scenes, rename, duplicate, delete, drag in the tree to reparent, attach a new script;
- the inspector writes props into the `node()` call in the scene file, and undo and redo work on the file; a shader's
  params get controls from its schema and are written to the node's `params`;
- each change rewrites only the text it touches, so the file stays the one the agent wrote. Nodes made in loops or
  helper functions show in the tree, dimmed, with the reason they can only be changed in code.

**Files** and **Script** are a file explorer and a code editor (Monaco, with types for draum, three.js and skap).
When the agent writes a file the person has open, the editor takes the new text; if the person has unsaved edits, the
two are merged line by line, and when both changed the same lines the editor shows the clash and asks which to keep.
Deleted files go to `.draum/trash`.

When a file changes, the game loads the new code and replays the run to the same tick (or starts over, as chosen),
with the old frame held on screen until the new one is ready. A changed asset, shader (`.shader.js`) or `.params.json`
is swapped in place without a reload, and the run goes on.

## How it works

The same game page runs in three ways: headless for the CLI (stepped from outside, one fresh page per job in a warm
Chromium), inside the studio, and on its own in a static build. Games import `draum`, `three` and the other
libraries by name through an import map, served from the engine's own install, so a game folder needs no
`package.json` and no build step.

Runs are repeatable: a fixed tick, a seeded random generator (`Math.random` included), Rapier's deterministic build
and input as recorded `[tick, action, strength]` events. A run in the CLI, a playtest and the person's play in the
studio all give the same result from the same seed and input, which is what makes replaying a note exact.

The server listens on loopback and refuses other host names (DNS rebinding); writes need a header that cross-site
pages cannot send. Listening on another address needs `DRAUM_PASSWORD` and a sign-in; the server does not start
there without one.

| Variable | |
|---|---|
| `DRAUM_PASSWORD` | required to listen off loopback (`draum dev --host 0.0.0.0`) |
| `DRAUM_GL` | WebGL in the headless browser: `auto` (Metal on macOS, SwiftShader elsewhere), `metal`, `vulkan`, `gl`, `swiftshader` |
| `DRAUM_TIMEOUT_MS` | how long one headless job may take (120000) |
| `DRAUM_NO_WARM` | do not use a running dev server's browser |

`DRAUM_GL` and `DRAUM_TIMEOUT_MS` apply to the process that starts Chromium. While `draum dev` runs, the other
commands use its browser, so set them on `draum dev`, or set `DRAUM_NO_WARM=1` on the command.

## Developing draum

```bash
npm run build       # the engine library, the pages and their types
npm run typecheck
npm test            # unit tests and end-to-end tests in headless Chromium
```

`test/fixtures/engine` is a game whose playtests check the engine itself (physics, areas, timers, pausing, assets,
instancing, scene changes, seeds) inside the browser; the end-to-end tests run it through the jobs, the server and the
CLI.

## Not in v1

Multiplayer, WebGPU, 2D tooling, navigation meshes and save games.

## License

Apache 2.0: see [LICENSE](LICENSE).
