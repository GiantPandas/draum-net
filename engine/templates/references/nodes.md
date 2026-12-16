# Nodes, meshes, cameras and lights

This covers the node types that are not bodies: Node3D, MeshInstance3D and its mesh and material literals, Camera3D
and which camera draws, the lights, WorldEnvironment, Timer and AudioStreamPlayer3D. Bodies, shapes, areas and rays
are in physics.md; Asset in assets.md; MultiMesh3D in many-things.md; ScreenEffect and shaders in shaders.md. Raw
three.js cameras and lights are in threejs-style.md.

Contents: The node types · Meshes and materials · Cameras · Lights · Facing

## The node types

| Node | Fields and methods |
|---|---|
| `Node3D` | the base: `position rotation scale visible name`, `globalPosition` (get or set; reading gives a copy), `addChild(n) removeChild(n) queueFree() getParent() getChildren() $(path) getNode(path) getNodeOrNull(path) findChild(name)`, `addToGroup(g) removeFromGroup(g) inGroup(g)`, `on(signal, fn) once off emit(signal, …args)`, `after(seconds, fn)`, `processMode` ('inherit', 'always', 'pausable': what it does while `tree.paused`), and everything an `Object3D` has |
| `MeshInstance3D` | `mesh`, `material`, `shadows` (see "Meshes and materials" below), `shader` and `params` (a material shader built on `material`: shaders.md) |
| `Camera3D` | `fov near far current`, `makeCurrent()`: see "Cameras" below |
| `DirectionalLight3D` | `color energy shadows shadowRange target direction`: see "Lights" below |
| `OmniLight3D` `SpotLight3D` | `color energy range shadows` (+ `angle`, `target` and `direction` for spots: the cone's half angle in radians, π/6 by default); no shadows unless `shadows: true` |
| `WorldEnvironment` | `background` (a colour or `[top, bottom]` gradient), `ambientColor ambientEnergy groundColor`, `fog: { color, near, far }` or `{ color, density }`, `environment: 'studio'` (reflections for metal) with `environmentIntensity` (0.3; at 1 it washes out the sun's shadows), `exposure` |
| `Timer` | `waitTime oneShot autostart timeLeft`, `start(t?) stop() isStopped()`; signal `timeout` |
| `Asset` | a skap asset: `src`, `params`, `materials`, `shadows`, `play(clip, { fade, speed, restart })`, `stop()`, `pose(clip, t)`, `clips`, `current`, `speed`, `status`; signal `animationFinished` (assets.md) |
| `MultiMesh3D` | many copies of one asset in one node (many-things.md) |
| `ScreenEffect` | a pass over the whole frame: `shader`, `params`, `order` (shaders.md) |
| `AudioStreamPlayer3D` | `stream` (a sound's name), `volume pitch loop autoplay positional`, `play() stop()`, `playing` (hud-and-sound.md) |

Bodies (`StaticBody3D`, `AnimatableBody3D`, `RigidBody3D`, `CharacterBody3D`), `Area3D`, `CollisionShape3D` and
`RayCast3D` are in physics.md.

## Meshes and materials

A `MeshInstance3D` takes a literal mesh and material, or three.js objects:

```js
node(MeshInstance3D, { mesh: { shape: 'box', size: [4, 0.5, 2] }, material: { color: '#c0a060', roughness: 0.4 } })
node(MeshInstance3D, { mesh: { shape: 'plane', size: [40, 40] }, material: { map: 'textures/grass.png', repeat: [20, 20] } })
node(MeshInstance3D, { mesh: new THREE.TorusKnotGeometry(1, 0.3), material: new THREE.MeshToonMaterial({ color: 'tomato' }) })
```

| Shape | Keys (metres) and defaults |
|---|---|
| `box` | `size` [1, 1, 1], `segments` 1 |
| `sphere` | `radius` 0.5, `segments` 32 |
| `plane` | `size` [width, depth] [2, 2], `segments` 1, lies flat facing +Y |
| `cylinder` `capsule` | `radius` 0.5, `height` 2 (a capsule's whole length, caps included), `segments` 32 |
| `cone` | `radius` 0.5, `height` 1, `segments` 32 |
| `torus` | `radius` 0.75, `tube` 0.25, `segments` 48, lies flat |

Material keys, all optional: `color` ('#rrggbb', a CSS name, 'rgb(…)', 'hsl(…)'), `roughness` (0.7), `metalness`
(0), `emissive`, `emissiveIntensity`, `opacity` (below 1 makes it transparent), `transparent`, `flatShading`, `map`
(an image in the game folder), and for the map `repeat: [u, v]` (how many times it fits across and along: `[20, 20]`
tiles grass on a 40 m floor) and `offset: [u, v]` (in map widths). The result is a MeshStandardMaterial. A wrong key
or value is an error at the `node()` call's file and line that says what it takes, and `draum check` reports it.
Maps load before the game starts (or, set from a script, before `see` and playtest shots are taken).

- Equal mesh and material literals share one geometry and one material in a run, and so do three.js geometries and
  materials given in props: every instance of the scene uses the same one, which is what you want. To change one
  node's material alone, give it a copy first: `this.material = this.material.clone()`.
- A map with `repeat` or `offset` gets a texture of its own (the image is shared), so other materials that use the
  same image are not tiled.
- A MeshInstance3D given no material draws with a grey material of its own, so `this.material.color.set('red')` (a
  hit flash) changes that node only. A MeshInstance3D made in a script reads `material` as null until it is added to
  the tree; it gets its default material when it enters.
- `mesh`, `material`, `shadows`, `shader` and `params` can be assigned at any time and redraw it. `mesh` cannot be
  null once it is in the tree (hide it with `visible = false`).

## Cameras

What draws, each frame: `tree.camera` when it is set, else the first camera in the tree (depth first, in children
order, a Camera3D or a THREE camera a script added with `this.add(camera)`), else the default camera at (0, 6, 12)
looking at the origin, with one warning:

```
  warning  no-camera: no camera: drawing from the default camera at (0, 6, 12) looking at (0, 0, 0). Add a Camera3D node, or put a THREE camera in a node with this.add(camera)
```

A Camera3D that enters the tree while `tree.camera` is unset makes itself `tree.camera`, so it takes over from raw
cameras wherever they are in the tree, also when a script adds it later. A raw camera draws when the tree has no
Camera3D (the first raw one in tree order), when `tree.camera` is set to it, or when the camera that draws is freed,
removed or set `current = false`: then the first camera left in tree order draws, a raw one too, with other Camera3D
nodes still in the tree.

- `Camera3D.current` reads true on the one camera that draws and false on every other. Set it to true (or call
  `makeCurrent()`) and that camera draws at once. Set it to false on the camera that draws and the first other camera
  in the tree becomes `tree.camera`, a raw one too. A Camera3D with `current: true` in its props draws when it enters,
  even over a camera a script chose.
- `tree.camera = cam` chooses any THREE camera (a raw one, a Camera3D's `camera`); it must be a camera
  (`tree.camera must be a THREE camera (got Mesh)`). A Camera3D that enters later without `current: true` leaves it
  as it is.
- `tree.camera` is cleared when the node that holds that camera leaves the tree (freed, taken out with
  `removeChild`, or gone with its scene), and when a raw camera that was in the scene is out of it at the end of a tick
  (`this.remove(cam)`). Then the first camera left in the tree draws, a raw one too, until a Camera3D enters. A camera
  a script never added to the scene stays `tree.camera`.
- A raw PerspectiveCamera gets the view's aspect each frame, so one made with `window.innerWidth / window.innerHeight`
  draws at the game's shape.
- `run` and `tree` print the camera that draws: `camera: Camera3D Camera (Main/Camera)`, `camera: raw
  PerspectiveCamera in Main/Arena at (0, 9, 11)`, `camera: none, the default camera at (0, 6, 12)`.
- A camera that follows something is a Camera3D script that moves in `process(dt)`: the starter's FollowCamera lerps
  toward the target with `1 - Math.exp(-smoothing * dt)` and calls `lookAt`.

## Lights

- `DirectionalLight3D` is sunlight. It shines along its −Z (turn it with `rotation` or `lookAt`), or toward `target`
  (a world point, from the node's position), or along `direction` (a world direction): `target: [0, 0, 0]`,
  `direction: [-1, -2, -1]`. `target` wins over `direction`. Both take `[x, y, z]`, `{ x, y, z }` or a Vector3, and
  a script can change them at any time; the node's rotation is never written. A bad value is an error where it is
  written.
- It casts shadows unless `shadows: false`; they cover `shadowRange` metres around what the camera looks at (12 m in
  front of it) and follow it. A second shadow-casting light draws the scene again for its shadows, so give fill lights
  `shadows: false`.
- `SpotLight3D` aims the same way. `OmniLight3D` shines all around up to `range` metres.
- A scene with no light node (a WorldEnvironment counts, for its ambient light) and no raw three.js light gets a
  default light rig. A raw light (a HemisphereLight or DirectionalLight a script added) turns the rig off, as plain
  three.js would light the scene: `lights: 2 raw lights (the default light rig is off)`.

## Facing

`lookAt(point)` turns a model's +Z toward the point (skap assets and glTF models face +Z) and a camera's or light's
−Z (the way they look). It takes `[x, y, z]`, `{ x, y, z }`, a Vector3, or `x, y, z`.
