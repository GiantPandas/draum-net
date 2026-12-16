# The CLI

This covers every `draum` command with its options and what it prints, the input flags, trace expressions, the
`repeatable:` line and the `habits:` block. Every sample below is from a real run of the starter game (`draum init`)
unless it says otherwise. What a playtest prints is in playtests.md; the habit rules one by one are in
threejs-style.md; shader checks are in shaders.md.

Contents: Finding the game · check · run · Input flags · Trace expressions · see · tree · inspect · Replays ·
playtest · feedback · dev · build · init · skap · skill · The habits block · The repeatable line

## Finding the game

The game folder is found from the current folder or a folder above it (the one with game.js), or give it as the last
argument (`draum check my-game`). Each command prints a report; read it, look at the images it writes, and fix what it
shows. Files go to `.draum/` in the game folder (traces, shots); each report says where.

| Command | What it does |
|---|---|
| `draum check` | checks every file, makes every scene once, checks assets and shaders, runs 2 s; run it after every change |
| `draum run` | runs headless and reports what happened |
| `draum see` | screenshots at game times, HUD included |
| `draum tree` | the node tree at a moment |
| `draum inspect <node>` | one node in full at a moment |
| `draum playtest` | runs `playtests/*.test.js` |
| `draum feedback` | the person's notes from the studio |
| `draum dev` | the studio, for the person |
| `draum build` | a static build in `dist/` |
| `draum init [dir]` | a starter game and AGENTS.md |
| `draum skap …` | skap's CLI, for assets |
| `draum skill` | the draum skill for coding agents |

## check

`draum check [--seconds 2]` checks every file (syntax with file:line, imports, game.js), makes every scene once (a bad
prop in any scene is an error at its file:line), lists actions, sounds, assets with their skap status and shaders with
theirs, loads the game and runs it with no input to catch errors. It ends `ok`, or with what fails and exit 1.

```
Starter · 7 files · main scenes/main.scene.js · 60 ticks/s · view 1280×720
scenes (each made once, nothing run):
  ok     scenes/coin.scene.js  3 nodes
  ok     scenes/main.scene.js  22 nodes
input: left, right, forward, back, jump
sounds: coin, jump
ran 2.00 s of scenes/main.scene.js with no input: no errors, 0 warnings
repeatable: yes (120 ticks, run in one go and in 7-tick steps with draws and pauses between)

ok
```

`draum check shaders/water.shader.js` checks one shader in full (shaders.md).

## run

`draum run [--seconds 10] [--hold …] [--press …] [--trace …] [--every 0.5] [--frames] [--scene file] [--seed n]
[--json] [--replay file|note:n]` runs headless and reports: errors with file:line, prints, warnings, signals, sounds,
the notable nodes (position, velocity, fields), groups, the HUD's text, the camera, what was cleaned up when nodes
left, and the cost per tick. `--json` prints the summary as JSON. It exits 1 when the game throws.

```
$ draum run --seconds 4 --hold right --press jump@2 --trace Player.position
Starter · scenes/main.scene.js · seed 1 · 4.00 s (240 ticks) in 0.08 s
input: right held 0+ s, jump pressed at 2 s
signals:
  Coin1.bodyEntered  ×1  at 0.37 s
sounds: coin ×1
nodes at 4.00 s:
  Main/Player  Player: CharacterBody3D  at (4.7, 0.82, 0)  vel (6, 0, 0)  on floor  · speed=6 jumpSpeed=7.5 coins=1
  Main/Coin2  Coin: Area3D  at (-3, 1, -2)
  Main/Coin3  Coin: Area3D  at (4, 2, -3)
  Main/Camera  FollowCamera: Camera3D  at (3.91, 6.75, 10)  · target="Player" offset=(0, 6, 10) smoothing=6
groups: coin 2
ui: #coins "1"
held at the end: right
camera: Camera3D Camera (Main/Camera)
cleaned up: 1 signal connection when their nodes left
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
perf: 0.100 ms/tick (scripts 0.050, physics 0.050); slowest tick 1.60 ms at 0.150 s; first tick 34.0 ms (warm-up, not counted); 19 nodes, 5 bodies
render: this run drew no frames, so perf is the ticks alone (run --frames draws every frame and times it; see times the frames it draws)
trace file: .draum/traces/run-20261206-181132.json (events, samples, and a recording: draum run --replay <file>)
```

(The player ran off the edge at 2 s and the starter put it back at the start.) Errors come first, each distinct one
once, with its count:

```
errors (1):
  scripts/coin.js:15:29  ReferenceError: spin is not defined  (Main/Coin1, in process)  ×180 from 0.00 s
```

`--frames` also draws every frame and times it:

```
frames: 119 drawn at 1280×720, 2.30 ms (prepareRender 0.02, render CPU 0.16, GPU wait 2.12) per frame; slowest frame 3.40 ms at 0.033 s; first frame 24.5 ms (compiling shaders, not counted); 11 draw calls and 2,644 triangles a frame (most 13, 2,802)
```

## Input flags

`run`, `see`, `tree` and `inspect` take the same input, repeated as needed:

- `--hold action` (the whole run), `--hold action@2` (from 2 s), `--hold action@1-3` (a span), `--hold 'action*0.5'`
  (half strength; quote it, or the shell reads `*` as a file pattern).
- `--press action@1.5` (0.1 s) or `--press action@1.5+0.4`.
- `key:<code>` holds or presses a key (a `KeyboardEvent.code`): `--hold key:ArrowRight@0-1`, `--press key:KeyR@2`. The
  game's key listeners get it, and the actions bound to the key are held meanwhile (input.md).
- `--press click:#start@0.5` clicks the centre of the element the selector matches; `--press pointer:400,300@1`
  presses the pointer at that point of the view in pixels and releases it (a click) when the press ends;
  `--press wheel:120@1` turns the wheel (deltaY in pixels). These three are presses only.

```
input: key:ArrowRight held 0–0.5 s, pointer:640,360 pressed at 0.5 s, wheel:120 pressed at 0.8 s, click:#coins pressed at 0.9 s
```

A wrong form is an error that says what it takes:

```
error: --press key:Foo: "Foo" is not a KeyboardEvent code (for example KeyA, Digit1, Space, ArrowLeft, Enter, Escape, ShiftLeft)
error: --press pointer:640: pointer takes x,y in view pixels (like pointer:400,300)
error: --hold click:#coins: click: is for --press (a click, a press of the pointer, a turn of the wheel)
```

A click on a selector that matches nothing is a warning in the run:

```
warnings (1):
     0.50 s  --press click:#start at 0.500 s: no element matches "#start" in the page (elements with ids: #coins, #win)
```

## Trace expressions

`--trace Player.position,@coin.length` samples values every 0.5 s (`--every 0.1` for finer). An expression is
`Name.field.sub` (a node by name), `Path/To/Node.field`, `@group.length`, `@group.0.position`, or `Name.method()`
for a method with no arguments. Quote an expression with `()` in it: `--trace 'Player.isOnFloor()'`. Fields of raw
three.js objects a script keeps work too: `--trace Arena.player.position.x`.

## see

`draum see [--at 1] [--hold …] [--press …] [--camera x,y,z:tx,ty,tz[:fov]] [--scale n] [--out file.png] [--scene
file] [--seed n] [--replay …]` takes screenshots at those game times (at most 12), HUD included: one PNG, or a strip
with the times. `--camera` looks from elsewhere. It ends with the last frame's draw calls, triangles and frame cost.

```
$ draum see --at 0,1,2 --hold right
Starter · scenes/main.scene.js · seed 1
input: right held 0+ s
3 frames at 0, 1, 2 s → .draum/shots/see-20261206-181134.png (640×360 each)
ui: #coins "1"
render: 11 draw calls, 2,610 triangles; frame cost at 1280×720: 2.16 ms (prepareRender 0.04, render CPU 0.18, GPU wait 1.94), the last frame drawn again 5 times
```

Look at the image. `draum see shaders/water.shader.js --mesh plane` draws one shader alone (shaders.md).

## tree

`draum tree [--at 0] [--hold …] [--press …] [--scene file] [--seed n] [--replay …]`: the node tree at that moment
(by default after `ready`, before the first tick): each node's name, script and type, local position and the file:line
of the `node()` that made it. Raw three.js objects a node holds are listed under it (threejs-style.md).

```
$ draum tree --at 1 --hold right
Starter · scenes/main.scene.js · seed 1 · at 1.00 s (60 ticks)
input: right held 0+ s
name  type  local position  file:line:col of the node() that made it
Main  Node3D  scenes/main.scene.js:6:16
  WorldEnvironment  scenes/main.scene.js:7:3
  DirectionalLight3D  scenes/main.scene.js:8:3
  Ground  StaticBody3D  (0, -0.5, 0)  scenes/main.scene.js:10:3
    CollisionShape3D#1  scenes/main.scene.js:11:5
    MeshInstance3D#1  scenes/main.scene.js:12:5
  …
  Player  Player: CharacterBody3D  (6, 0.82, 0)  scenes/main.scene.js:19:3
    CollisionShape3D#3  scenes/main.scene.js:20:5
    MeshInstance3D#3  scenes/main.scene.js:21:5
  Coin2  Coin: Area3D  (-3, 1, -2)  scenes/coin.scene.js:4:16
  …
  Camera  FollowCamera: Camera3D  (5.05, 6.82, 10)  scenes/main.scene.js:28:3
19 nodes in the tree; Name#n is the n-th node that goes by a name several share (draum inspect Name#n)
camera: Camera3D Camera (Main/Camera)
cleaned up: 1 signal connection when their nodes left
```

## inspect

`draum inspect <node> [--at 0] [same flags as tree]`: one node at that moment: where it was made, transform, state,
the built-in props, script fields, groups, signals, children. The node is a name, a path (`Level/Player`) or a
`Name#n` that `tree` shows when names repeat (`Coin#5`); a node with no name goes by its type.

```
$ draum inspect Player --at 1 --hold right
Starter · scenes/main.scene.js · seed 1 · at 1.00 s (60 ticks)
input: right held 0+ s
Main/Player  Player: CharacterBody3D
made at: scenes/main.scene.js:19:3
position (6, 0.82, 0) (global (6, 0.82, 0))  rotation (0, 0, 0)  scale (1, 1, 1)
state:
  onFloor true
props (CharacterBody3D):
  layer 1
  mask 65535
  friction 0.5
  bounce 0
  velocity (6, 0, 0)
  upDirection (0, 1, 0)
  floorMaxAngle 0.79
  floorSnapLength 0.1
  stepHeight 0
  platformOnLeave "addVelocity"
script fields (Player):
  speed 6
  jumpSpeed 7.5
  coins 1
groups: none
signals connected: none
children: CollisionShape3D#3, MeshInstance3D#3
```

## Replays

`--replay <file>` on `run`, `see`, `tree` and `inspect` runs a recording again: a trace file from `run`, a playtest's
trace (playtests.md, "Looking at a test again"), or `note:3` for the recording of the person's note 3. It takes the
recording's scene, seed and input, and checks that the game does the same:

```
input: replay of .draum/traces/run-20261206-174721.json (6 input events, 4.00 s)
replay: matches the recording (5 checkpoints, last at tick 240)
```

`draum see --replay note:3` shows the moment a note was written. A session the person recorded in the studio on a
scaled stage or at a device pixel ratio of 2 replays in the CLI within one pixel of where the pointer was (mouse
events carry whole pixels); the studio's own replay of it is exact.

## playtest

`draum playtest [paths…] [--grep pattern]` runs `playtests/*.test.js`, or the files and folders given, and only the
tests whose name matches `--grep`: `draum playtest playtests/level1.test.js --grep jump`. It exits 1 when a test
fails. Its report is in playtests.md.

## feedback

`draum feedback [--all]` lists the person's open notes from the studio (node, game time, point, screenshot,
recording); `--all` lists closed ones too. `draum feedback --done 3 --reply "made the gap shorter"` closes one and
shows the reply to the person; `--reopen 3` opens it again. With none:

```
no notes
```

## dev

`draum dev [--port 3090] [--host 127.0.0.1]` starts the studio for the person: the game live with hot reload, pause
and step, the inspector, the scene and script editors, notes. It takes the next free port when one is taken. A host
other than loopback needs `DRAUM_PASSWORD`. While it runs, CLI commands on this game run in its warm browser.

```
$ draum dev my-game
draum dev: http://127.0.0.1:3090/
watching my-game; run, see, playtest and check on this game use this server's browser. Ctrl+C stops it.
```

## build

`draum build [--out dir]` writes a static build to `dist/` (or `--out`) and prints the JS size by package:

```
built Starter → dist: 6 game files bundled, 1 other file copied. Serve the folder with any web server, e.g. npx serve dist
dist: 5.47 MB of JS (rapier 3.97, three 0.93, draum 0.47, skap 0.02, game 0.00, other 0.07) and 0.00 MB of game files
```

It refuses while a game file has a habit error (playtests are not in the build, so theirs do not stop it), and exits 1:

```
build: 2 habit errors; fix them or add // habit-ok: <rule> on the line
  scripts/busy-wait.js:9:5  busy-wait: this loop waits on the clock, but game time moves only between ticks, so it never ends. Wait with this.after(seconds, fn), setTimeout or a Timer node
  scripts/string-timer.js:5:5  string-timer: setTimeout with a string of code is not supported. Pass a function
```

(From the lint fixture, which has one error of each kind.)

## init

`draum init [dir]` writes the starter game into a folder (not over a game.js that is there) and the overview into
AGENTS.md (appended when AGENTS.md has other text, left as it is when it has the overview already):

```
$ draum init my-new
wrote my-new/game.js, my-new/ui.html, my-new/playtests/main.test.js, my-new/scenes/coin.scene.js, my-new/scenes/main.scene.js, my-new/scripts/coin.js, my-new/scripts/follow_camera.js, my-new/scripts/player.js, my-new/AGENTS.md
next: draum check my-new   ·   draum see my-new --at 0,2 --hold right   ·   draum dev my-new
$ draum init my-new
my-new/game.js exists; the starter game was not written
my-new/AGENTS.md already has the draum section; left as it is
next: draum check my-new   ·   draum see my-new --at 0,2 --hold right   ·   draum dev my-new
```

## skap

`draum skap …` is skap's CLI for the game's assets (`draum skap render assets/chest.asset.js --views front,iso`,
`draum skap check`, `export`, `animate`, `view`); `draum skap --help` lists it. skap.md covers it.

## skill

`draum skill` prints the draum skill's SKILL.md: a frontmatter, a marker line, and the overview. The skill also has
`references/`, one file per topic (these files).

- `draum skill --ref scripts` (or `--ref scripts.md`, or `--ref references/scripts.md` as the overview names it)
  prints one reference. In a game folder, this is how to read one. An unknown name is an error that lists the names.
- `draum skill --install` writes SKILL.md and references/ to `~/.claude/skills/draum/`; `--dir <path>` writes them
  there instead. Files draum did not write are left alone.
- `draum skill --check [--dir <path>]` compares every file of an installed skill with this draum's, and exits 1
  unless it is up to date. A stale skill names the first file that differs or is missing.

```
$ draum skill --check --dir my-skill
skill: not installed at my-skill; run draum skill --install
$ draum skill --install --dir my-skill
skill: installed draum 0.1.0 at my-skill: SKILL.md and 14 references
$ draum skill --check --dir my-skill
skill: up to date (draum 0.1.0, my-skill)
$ draum skill --check --dir my-skill          # after an edit to SKILL.md
skill: stale: my-skill/SKILL.md differs from this draum (0.1.0); run draum skill --install
$ draum skill --check --dir my-skill          # after deleting references/porting.md
skill: stale: my-skill/references/porting.md differs from this draum (0.1.0); run draum skill --install
$ draum skill --ref nope
error: no reference "nope" (references: assets, cli, hud-and-sound, input, many-things, nodes, physics, playtests, porting, scenes, scripts, shaders, threejs-style, skap)
```

## The habits block

`check` and `run` print a `habits:` block when the game's files use code the harness cannot keep repeatable or that
does nothing here: one line per site, `level  file:line:col  rule: what happens and what to use instead`. This
sample is `check` on the lint/rules fixture, cut where `…` stands:

```
habits:
  error  playtests/playtest-await.test.js:5:3  playtest-await: t.wait(...) returns a promise: without await the test goes on before the ticks run. Write await t.wait(...)
  error  scripts/busy-wait.js:9:5  busy-wait: this loop waits on the clock, but game time moves only between ticks, so it never ends. Wait with this.after(seconds, fn), setTimeout or a Timer node
  error  scripts/string-timer.js:5:5  string-timer: setTimeout with a string of code is not supported. Pass a function
  …
  warning  scripts/cap.js:6:14  xhr: XMLHttpRequest loads on real time and is not tracked. Use fetch(url)
  warning  scripts/cap.js:7:14  xhr: XMLHttpRequest loads on real time and is not tracked. Use fetch(url)
  warning  scripts/cap.js:8:14  xhr: XMLHttpRequest loads on real time and is not tracked. Use fetch(url)
  warning  xhr: +2 more like this in scripts/cap.js
  …
  info  scripts/module-state.js:8:5  module-state: module state lasts as long as the page: reloadCurrentScene, changeScene and t.start() keep it. Each run, playtest test and replay, and the studio's Restart, start a fresh page. Keep game state on a node or an autoload

3 errors in the files; fix these and check again
```

- An error fails `check` and stops `build`. Warnings and info lines do not.
- A rule shows at most 3 sites per file, then `+N more like this`. `run` shows the first 10 lines, then
  `… 16 more: draum check lists all`.
- `// habit-ok: <rule>` on the line (or the line above) silences that rule there, when the code is right as it is.
- Runtime warnings with a rule (an unknown action or sound, an async hook) join the block.

threejs-style.md has every rule with its message and its fix.

## The repeatable line

`check` runs the game twice from the start with no input, once in one go and once in 7-tick steps with a draw and a
pause of real time after each, and compares the state of the two runs tick by tick:

```
repeatable: yes (120 ticks, run in one go and in 7-tick steps with draws and pauses between)
```

When they differ, it names the first tick and value, and the habits above it usually name the cause:

```
habits:
  warning  scripts/probe.js:8:23  crypto-random: crypto numbers differ on every run. Use Math.random() or this.tree.random, which are seeded
…
repeatable: no: at tick 1 Probe.cryptoRoll is 6046379 in one go and 8784524 in steps. Something reads real time, real random numbers or input that is not recorded; the habits above name likely causes
```

(From the crypto_repeat fixture.) A game that does not repeat does not replay the same, and its playtests can pass
once and fail the next time.
