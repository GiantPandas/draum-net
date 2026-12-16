# HUD and sound

This covers `ui.html` (the HUD), `tree.ui`, on-screen buttons, what happens to the HUD on a scene change, CSS
transitions, and sounds: `tree.playSound`, `AudioStreamPlayer3D` and misspelt sound names. Input actions are in
input.md; changing the HUD from plain DOM code is in threejs-style.md.

## The HUD

`ui.html` is HTML drawn over the game at the game's view size and scaled with it (white 16 px system-ui text unless
its own styles say otherwise). Something hidden at the start gets `style="display: none"` on the element.

Clicks pass through the HUD to the game, except on elements with `data-action`, on `<button>`s and on elements with
`class="interactive"`, which take them.

Scripts change it through `tree.ui`:

- `tree.ui.set('#coins', 3)` sets an element's text (numbers rounded to 3 decimals).
- `tree.ui.show('#win', true)` shows an element (it clears `display: none`; one hidden by a stylesheet shows as a
  block) and `tree.ui.show('#win', false)` hides it.
- `tree.ui.style('#bar', 'width', '40%')` sets an inline style. The name is the CSS name (`background-color`) or the
  same in camelCase (`backgroundColor`); custom properties (`--glow`) are set as they are.
- `tree.ui.$(selector)` is the element. A selector that matches nothing is an error that lists the elements with
  ids: `ui: no element "#scroe" in ui.html (elements with ids: #coins, #win)`.

`draum run` prints the text of every shown element with an id, so give the ones that matter ids:
`ui: #coins "1"`. An element's text includes its shown children's (`<div id="score">Score <b>3</b></div>` gives
`"Score 3"`, a hidden panel inside it gives nothing), and long texts are cut at 80 characters.

## On-screen buttons

An element with `data-action="jump"` holds that action while a mouse button or a finger is down on it, so on-screen
move and thrust buttons work; a click with no hold presses it for one tick. A press on it does not also press
`mouse:left`. Headless, `--press click:#jump@1` (cli.md) and `t.click('#jump')` (playtests.md) press it the same way.

## The HUD on a scene change

`changeScene` and `reloadCurrentScene` put the HUD back as ui.html has it: text, attributes, children and form
values. The elements stay the same objects, so a reference a script holds to one stays good. These stay as they are:

- elements with `data-keep`, with everything inside them (a score panel that lasts across levels);
- what autoloads added or changed;
- what the new scene's constructors wrote.

So a level's HUD changes go when the level goes, and a `GameState` autoload keeps the HUD it owns.

## CSS transitions

CSS transitions and animations in ui.html run on real time, not on game time. `see` and playtest shots show their end
state. When a HUD change must follow the game exactly (a bar that drains with a timer), set the style from
`process` with `tree.ui.style`.

## Sound

`sounds` in game.js names each sound: a ZzFX parameter list (design them at https://killedbyapixel.github.io/ZzFX/)
or an audio file in the game folder (`'sfx/door.ogg'`).

- `tree.playSound(name, { at, volume, pitch })` plays one. `at` places it in the world (`[x, y, z]`, `{ x, y, z }`
  or a Vector3); without it the sound is not placed.
- An `AudioStreamPlayer3D` (`stream volume pitch loop autoplay positional`, `play() stop()`, `playing`) plays its
  `stream` from where the node is. With `positional` (the default) the sound moves with the node while it plays, and
  it stops when the node leaves the tree.
- The listener is the camera that draws, so sounds pan and fade as the camera and the nodes move.
- The browser starts sound after the person's first click or key.

Headless runs are silent, but every sound played is in the trace and `draum run` counts them: `sounds: coin ×1`.

A sound game.js does not have plays nothing and is not traced. `draum check` finds the literal names, also a
`stream` given as a prop or a field, and `run` warns once per name with the line that asked for it:

```
  warning  scripts/music.js:9:19  unknown-sound: no sound "tehme" in game.js sounds (sounds: jump, coin)
```
