# Input: actions, bindings and the keys behind them

This covers input actions: how game.js binds them to keys, mouse buttons and gamepads, how scripts read them, what
a misspelt action does, and how scripted input reaches a game that reads keys itself. The `input` block of game.js
is shown in scenes.md. On-screen buttons are in hud-and-sound.md, window key listeners in threejs-style.md, and
driving input from the CLI and playtests in cli.md and playtests.md.

## Bindings

`input` in game.js maps each action to a list of bindings. Bindings are `KeyboardEvent.code` names (`KeyW`, `Space`,
`ArrowUp`, `ShiftLeft`, `Digit1`), `mouse:left|right|middle`, gamepad inputs
`pad:a b x y lb rb lt rt select start l3 r3 up down left right` and stick halves
`pad:lx- lx+ ly- ly+ rx- rx+ ry- ry+` (`ly-` is the left stick pushed up). A binding draum does not know is an error
in game.js that `draum check` reports. Every connected gamepad counts. Change a game's keys in game.js; the scripts
stay as they are.

## Reading actions

Framework-style scripts ask about actions:

- `Input.isActionPressed(a)` (held at half strength or more), `isActionJustPressed(a)`, `isActionJustReleased(a)`
- `Input.getActionStrength(a)`: 0 to 1 (keys and buttons give 1; sticks are analog with a 0.2 dead zone; triggers
  are analog with none)
- `Input.getAxis(negative, positive)`: -1 to 1, e.g. `Input.getAxis('left', 'right')`
- `Input.getVector(negX, posX, negY, posY)`: a Vector2 no longer than 1, e.g.
  `Input.getVector('left', 'right', 'forward', 'back')`

`Input` works while a game runs (in hooks, timers and handlers). Actions are what runs record, so a recording
replays them exactly.

## Unknown actions

An action game.js does not define is never pressed and reads 0. `draum check` finds the literal names with nothing
run, and `run` shows the same line under habits:

```
habits:
  warning  scripts/player.js:14:37  unknown-action: no action "jmup" in game.js input (actions: left, right, forward, back, jump)
```

A name built at run time, which `check` cannot read, shows in `run` the same way, once per name, ending in
`at scripts/player.js:14:17`: the line that first asked for it.

## The keys behind actions

- Live, only a person's events press actions. An event that game code dispatches presses nothing. A key bound to an
  action does not scroll the page or type into it.
- In `run`, `see`, `tree`, `inspect` and playtests, a key or button sent as a device event (`--press key:KeyD`,
  `t.key('KeyD')`) holds the actions bound to it, as it does live.
- The other way round, an action held or released with no key behind it (`--hold right`, `t.press('jump')`) also
  sends the keydown and keyup of its first key binding, or a left click for an action bound only to `mouse:left`. A
  game that listens to keys itself moves as it would live.
- A replay takes its actions and its key events from the recording only, and adds none.
