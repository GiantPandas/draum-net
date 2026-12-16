# Assets: models in a game

This covers using 3D models in a game: the `Asset` node, when assets load, changing one while the game runs, what
`check` says about them, and glTF files. Writing the models themselves is in skap.md. Thousands of copies of one
asset are in many-things.md; shaders on an asset's parts are in shaders.md.

## The Asset node

Models are skap assets: `assets/<name>.asset.js` files written the way skap.md says, shown in a game with
`node(Asset, { src: 'assets/chest.asset.js', params: { width: 1.2 } })`.

| Field | What it is |
|---|---|
| `src` | the asset file, from the game folder |
| `params` | over the asset's defaults and its `.params.json` |
| `materials` | shaders for its parts (shaders.md, "Using them") |
| `shadows` | casts and receives shadows (true) |
| `play(clip, { fade, speed, restart })`, `stop()` | runs a clip, or stops it |
| `pose(clip, t)` | sets one moment of a clip |
| `clips`, `current`, `speed` | the clip names, the clip playing (or null), its speed |
| `status` | 'ok', 'warn' or 'broken' |
| signal `animationFinished` | a clip that does not loop ended (with the clip name) |

Scale models to the game in metres (a door is 2 m tall), and make the asset face +Z.

## When assets load

Every asset that a `node()` call names when its file loads (a scene, game.js, or the top level of a script) is loaded
before the game starts, once for each set of `params`; one that throws or does not load shows as a placeholder with
status 'broken'. An `Asset` or `MultiMesh3D` that enters the tree later with a `src` and `params` no file named is an
error (`new Asset()`, `node()` inside `ready`, `instantiate({ params })` with new values), so describe each variant at
the top level of a file and instance that:

```
errors (1):
  scripts/spawner.js:5:10  the asset assets/block.asset.js with params {"size":2} was not loaded before the game started: describe it with node(Asset, { src, params }) at the top level of a scene or script file, so it loads with the game  (Main/Spawner/Asset, in entering the tree)  at 0.00 s
```

## Changing an asset while the game runs

`src`, `params` (a new object or a change in place) and `shadows` can change on an Asset in the tree. When the game
loaded that asset with those params at the start, the model is built again in the same tick. Otherwise it loads first
and is built at the start of a later tick, at the same tick in every run and its replay.

## Checking and looking

`draum check` gives every asset the status `draum skap check` gives it (ok, warn or broken, with the params the
scenes use) and its first problem:

```
assets (skap check):
  ok     assets/block.asset.js
  ok     assets/stick.asset.js  clips: wave
```

`draum skap render assets/chest.asset.js --views front,iso` shows one model with its defaults and `.params.json`
only; pass a scene's params with `--set width=1.2`, one per param.

## glTF and other files

A glTF model, a texture or a JSON file loads from the game folder with three's loaders or `fetch`, with paths relative
to the game folder (`new GLTFLoader().load('models/crate.glb', …)`). Loads started in `ready()` finish before the
first tick, so the model is there when the game starts. Add what they give to a node with `this.add(gltf.scene)`.
threejs-style.md has the worked example and the rules for loads.
