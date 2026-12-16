# skap: plan

A 3D modeler for game assets, made for the AI first. Models already write three.js well, so instead of teaching them Blender (built for
people, driven through a Python API they half-know), the model is a plain JavaScript file of three.js. The AI writes
and edits it with the edit tools it already has, and runs a CLI to render it, check it, animate it and export it. A web
viewer is for the person: it shows the model live as the file changes and takes feedback.

No new tool for the AI to learn: files, a shell, and PNGs it reads like any other picture.

The target is game assets: props, environment pieces and rigged characters, exported as GLB for Godot, Unity, Unreal
or the web. CAD-style parts (a gear, a printable bracket) still work, with STL export for printing.

History: on 2026-12-05 Anirban first agreed a web editor with an MCP server and a document model (gizmo edits as data,
headless renders, primitives), then replaced it the same day with this CLI + files + viewer shape. Later the same day
he set the target: 3D modeling for game assets, not CAD, and picked all four game features for v1 (textures + UVs,
budgets + LODs, named clips, rigged characters). It started as "threeforge", which was already taken on npm. He
renamed it dvalin, then skap (Old Norse *skapa*, to shape), which is easier to say. The game engine for its assets is
draum.

## The model file

An ES module of plain three.js with real imports:

```js
// chest.asset.js
import * as THREE from 'three';
import { lid } from './parts/lid.js';            // other files of the model, by relative import

export const asset = {                           // the header: a plain literal, read without running the file
  format: 1,
  type: 'prop',
  name: 'Treasure chest',
  tags: ['dungeon', 'loot'],
  budget: { triangles: 3000, materials: 3, texture: 1024 },  // optional; check warns when over
  lods: [0.5, 0.2],                                          // optional; triangle ratios of LOD1, LOD2
};

export const params = {                          // a literal too, so an editor can show it before building
  width: { type: 'number', default: 0.9, min: 0.4, max: 2, step: 0.05 },
  wood:  { type: 'color',  default: '#8a5a33' },
};

export default function build({ width, wood }) {
  const root = new THREE.Group();
  // ... name the parts: mesh.name = 'body', 'lid', 'lock' …; textures drawn on a canvas or loaded from files
  return root;                                     // any Object3D, or a BufferGeometry
}

// optional: named animation clips, t in seconds
export const clips = {
  open: { duration: 1.2, animate(root, t) { root.getObjectByName('lid').rotation.x = -1.9 * Math.min(t / 1.2, 1); } },
  idle: { duration: 2, loop: true, animate(root, t) { /* … */ } },
};
```

- Units are metres, Y up (glTF and the engines). The base of the asset sits on y = 0, centred on the origin (its
  pivot). A CAD-style model may say `units: 'mm'` in its header; it is scaled to metres when loaded, and STL export
  writes millimetres again.
- Composition is JavaScript: a part is a function in another file, imported where it is used.
- Imports allowed: `three`, `three/addons/…`, `three-bvh-csg`, `three-mesh-bvh`, `manifold-3d`, `skap/kit`, and
  relative files of the model's own folder. `build` may be `async` (manifold-3d and texture loading need it).
- Textures: drawn in code on a canvas (`THREE.CanvasTexture`), or image files next to the model loaded by URL
  (`new URL('./bark.png', import.meta.url)`). Exports embed them in the GLB.
- Rigging: `skap/kit` builds a skeleton from a short spec of bone positions and skins a mesh to it, with smooth
  automatic weights (by distance to the bones) or rigid weights per part. Clips then move bones like any other part.
- The model runs in a browser (headless Chromium for the CLI, the person's browser for the viewer), never in Node.

Beside it, written by the viewer and read by the CLI:

- `chest.params.json`: the values the person set with the viewer's sliders. The CLI uses them by default, so the AI
  renders what the person is looking at. `--params` overrides them for one run.
- `chest.feedback.md`: the person's notes, each pinned to a point on a part, with a screenshot of the view it was made in
  (`.skap/feedback/<n>.png`). The AI reads the file; `skap feedback` prints the open ones.

## The asset format

Agreed with Anirban on 2026-12-05: an engine must be able to tell what an asset is, and whether it is broken, without
trusting it.

- **Files.** One asset per file, named `<name>.asset.js`. Helper modules (`parts/lid.js`) have no suffix and are not
  assets. Side files share the stem: `chest.params.json`, `chest.feedback.md`. Tools find assets by file name alone.
- **Header.** `export const asset = { format: 1, type, name, tags?, description?, author?, license?, units?, budget?,
  lods? }`, a plain literal (no variables or calls). `type` is one of `prop`, `character`, `creature`, `vehicle`,
  `weapon`, `building`, `foliage`, `terrain`, `effect`, `part`; another lowercase name is allowed with a note (a game's
  own kinds, like `spell`). Known types get type checks: a character or creature without a skeleton is flagged, a
  `part` that is not watertight is flagged.
- **Status.** Every asset is `ok`, `warn` or `broken`, from three levels of checks:
  1. static, nothing runs: the file parses, imports only allowed libraries and files that exist, has a valid header
     literal and a default export. Any failure: `broken`.
  2. build: `build()` returns an Object3D without throwing; no NaN or empty geometry; clips valid; skins valid (weights
     sum to 1, bone indices in range). Any failure: `broken`.
  3. quality: over budget, pivot off the base centre, textures without UVs, textures too big. These make it `warn`.
- **Manifest.** `skap manifest assets/` writes `assets.manifest.json`: per asset its path, type, name, tags,
  params, clips, triangles, status and problems, a thumbnail (`thumbs/<name>.png`), and a sha256 over the file and every
  file it imports. An engine's asset browser reads it (type icons, thumbnails, status badges); a hash that no longer
  matches means the asset changed or got damaged since it was checked: `stale`.
- **Safe loading.** `loadSafe()` in the runtime never throws: a broken asset comes back as a status, its problems and a
  red placeholder box labelled with the error, so one bad file cannot break a scene.

## The model file is the asset

A three.js game or app can use a model file as the asset itself, keeping everything programmatic: params at runtime,
seeded variants, clips driven by game state.

```js
import { load } from 'skap/runtime';
import * as chest from './assets/chest.asset.js';

const c = await load(chest, { width: 1.2 });   // build() with params resolved, units applied
scene.add(c.root);
c.pose('open', 0.4);                           // a clip at any t, from any game value
const clips = c.bake();                        // or keyframed AnimationClips for an AnimationMixer
```

- `skap/runtime` is the one loader: the viewer, the CLI's render page and a game all use it, so what the person
  approved in the viewer is what the game builds. It reads the header, resolves and clamps params, applies `units`,
  keeps the rest pose, runs and bakes clips, validates the build, hashes sources the way the manifest does, and
  `loadSafe()` turns failures into a status and a placeholder. Plain ESM, `three` as a peer import, nothing else.
- The model's imports (`three`, addons, `skap/kit`, `three-bvh-csg`, `manifold-3d`) are ordinary npm imports, so
  the game's bundler resolves them; there must be one copy of `three`.
- Building costs time at load: basic shapes take milliseconds, CSG and manifold longer. A game caches builds by params
  and shares their geometry; heavy assets can be baked to GLB instead.
- An asset is code, so loading one runs it: right for your own assets; others' (mods, user content) belong in a worker
  or baked to GLB first.

`export --format module` bundles a model (its own files and the kit inlined, libraries left as imports) into one ES
module that also exports `create(values)`, with a `.d.ts` typed from its params, for three.js projects that do not want
skap as a dependency. GLB stays the format for Godot, Unity and Unreal.

## The CLI

`skap <command> <model.js> [options]`. Output is short and plain for local models: a few lines, file paths.

| Command | Does | Prints |
| --- | --- | --- |
| `render` | renders views into one PNG: `--views front,right,top,iso` (default `iso`) or az/el pairs like `30/20`, `--mode shaded\|wire\|normals\|clay\|uv`, `--clip open --t 0.6`, `--lod 1`, `--bones`, `--size 512`, `--out` | the PNG's path, size in metres, triangles; or the error with file and line |
| `check` | builds it and inspects it | the part tree (names, triangles, size, material), totals (triangles, draw calls, materials, textures and their memory, bones) against the budget, the pivot, and warnings: NaN, empty geometry, missing normals or UVs, textures too big or not a power of two, skin weights, inside-out parts, a size that looks like the wrong unit |
| `export` | `--format glb\|module\|stl\|obj`, `--out`, `--parts lid,body`, `--lods 0.5,0.2` | the file, its size; for GLB: clips, skins, textures, LODs; for STL: watertight or not, volume in cm³ |
| `animate` | renders frames of a clip: `--clip walk`, `--frames 12`, `--view iso` | a contact sheet PNG for the AI, and with `--video` an MP4 |
| `view` | starts the viewer on the file or a folder of models, reloads on every save | the URL |
| `feedback` | lists the person's open notes; `--done 3` closes one | one line per note + its screenshot path |
| `manifest` | checks every `*.asset.js` under a folder, renders thumbnails, writes `assets.manifest.json` | one line per asset: status, type, name, problems |
| `init` | writes a starter model and an `AGENTS.md` section that tells an agent how to use skap | the files |

Axis views (front/back/left/right/top/bottom) are orthographic, like Blender's numpad views, so proportions can be read
off them; `iso` and az/el views are perspective. Each tile is labelled with its view and the model's size, over a metric
grid. A model error prints the stack line in the model's file, so the AI can go straight to it. The `uv` mode puts a
numbered checker on every surface, to see UV stretching and seams.

GLB is metres, Y up, as glTF says; every clip becomes a named glTF animation (transforms of parts and bones sampled per
frame), skinned meshes keep their skeleton, and textures are embedded. `--lods` adds simplified copies of each mesh
(meshoptimizer, UV seams kept) named `<part>_LOD1`, `<part>_LOD2` beside `<part>_LOD0`, the naming Unity turns into an
LOD group. STL is written in millimetres, Z up (as slicers expect, ready for the PrusaSlicer MCP); OBJ in metres, Y up.

## The viewer (for the person)

`skap view chest.asset.js` → `http://localhost:3080`.

- Live: watches the model's folder and reloads the model on every save (the camera stays where it was), so the person
  watches the AI work. A build error shows in a bar with file and line, over the last good model.
- Look around: orbit/pan/zoom, frame all/selected, axis views, shaded / wireframe / normals / clay, lighting presets
  (RoomEnvironment studio, sun + sky, dark rim), exposure, grid, shadows.
- Inspect: click a part to select it (outline); the outliner lists the part tree by name; a panel shows its size,
  triangles and material, and the asset's totals against its budget. A measure tool for the distance between two
  picked points. UV checker mode, bones shown over the model, and an LOD picker.
- Params: sliders made from `export const params`; changing one rebuilds live and saves `chest.params.json`.
- Animation: a clip picker, play/pause and a timeline.
- Feedback: pin a note on a point of the model; it goes into `chest.feedback.md` with a screenshot. Notes show as pins,
  and as done once the AI closes them.
- Export buttons (GLB, STL, OBJ), the same exporters as the CLI.

The viewer edits nothing in the model's code: the AI owns the code; the person steers with params and notes.

## How it works

- One Node package with a `skap` bin. The CLI starts a small local server for the model's folder and a headless
  Chromium (Playwright), loads a render page that imports the model, renders, and closes. Chromium uses the GPU where
  there is one and SwiftShader otherwise.
- The model is served as plain ES modules; an import map points `three` and the other libraries at their npm files.
  Each reload imports from a new URL prefix, so every file of the model is fetched fresh, with no bundler.
- The viewer is the same server, kept running, with a WebSocket that says when files changed. When it is running, the
  CLI uses its warm Chromium instead of starting one (a render in well under a second instead of two or three).
- The viewer listens on 127.0.0.1 by default and needs no login there. With `--host 0.0.0.0` (e.g. on friday) it needs
  a password from the required `SKAP_PASSWORD` env var, and refuses to start without it.

## Stack

TypeScript on Node 20+.

| Part | Library |
| --- | --- |
| 3D | `three` 0.187 (+ addons: OrbitControls, RoomEnvironment, Sky, GLTFExporter, STLExporter, OBJExporter, SkeletonUtils), `three-bvh-csg` 0.0.19, `three-mesh-bvh` 0.10, `manifold-3d` 3.5 |
| LODs | `meshoptimizer` 1.3 (simplifier, wasm) |
| CLI | `commander`; `playwright` 1.65 (Chromium) |
| Server | Fastify 5 + `@fastify/websocket`, `@fastify/static`; `chokidar` 5 |
| Viewer | Vite 8, React 19 |
| Checks | `manifold-3d` (watertight, volume), `acorn` (syntax errors with a line before anything runs) |
| Video | `ffmpeg-static` (optional dependency) for `animate --video` |
| Tests | Vitest, Playwright; `@gltf-transform/core` to read exported GLBs back |

## v1 is done when

- A three.js page imports the chest's model file through `skap/runtime`, builds it with other params and
  poses its clip; `export --format module` gives a module that does the same without skap installed.
- An agent with only file edits and a shell makes a textured treasure chest with an `open` clip and a rigged low-poly
  character with `idle` and `walk` clips, renders them from four angles, and fixes what it sees.
- The person watches it live in the viewer, changes a param with a slider and leaves a note on a part; the agent reads
  the note, fixes it, closes the note.
- A clip renders as a contact sheet and an MP4.
- The chest and the character export to GLBs that read back cleanly with their named clips, the character's skin,
  the chest's embedded texture and LOD1/LOD2 meshes; `check` reports both against their budgets.
- CAD still works: the gear and bracket examples (`units = 'mm'`) export STLs that pass the watertight check.
  (three-bvh-csg cut-outs leave open edges, fine for game assets; printable parts use manifold-3d.)
- Tests cover param parsing, the checks, render/export/animate through the CLI, the rig kit, and the viewer's reload,
  params and notes.
- The README has how to run it on any machine and a short demo walkthrough; `skap init` writes the agent's
  instructions.

### Where it stands (2026-12-05)

All of the above is met except a test for the viewer's live reload, which was checked by hand in the browser.

- The chest (`examples/props/chest.asset.js`) and the knight (`examples/characters/knight.asset.js`) were built by two
  agents working from `templates/AGENTS.md` and the CLI. Each looked into `src/` once: the chest agent to understand LODs,
  the knight agent for the kit's options. Both gaps are now in the guide.
- Gears and bracket STLs are watertight (manifold-3d). 50 tests pass, including the CLI jobs end to end.
- Open, from the agents' reports:
  - `check` should list LODs per part, and say why a part does not reduce.
  - It should flag zero-area triangles.
  - The pivot note should measure a character from its feet.
  - It should report how far a clip goes below the ground.
  - Its material lines should show the material names.
  - The `--bones` overlay should draw leaf bones.
  - `skinParts` should be able to name each piece in one call.
  - Export should warn that `flatShading` does not survive glTF.

## Not in v1

An MCP server (a thin wrapper over the CLI can come later for agents without a shell), a Vite plugin for games (hot
reload of assets in the running game, baking chosen assets to GLB at build time), colliders and sockets in the
contract, a hybrid GLB + live-module export, gizmo editing in the viewer,
mesh editing, sculpting, UV editing by hand, texture baking, AI-generated textures, morph targets, path-traced renders
(`three-gpu-pathtracer` later), FBX, USDZ and 3MF.
