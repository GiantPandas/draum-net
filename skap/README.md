# skap

The name comes from the Old Norse *skapa*, to shape or create.

3D modeling for game assets, made for AI agents. An asset is a plain three.js file (`chest.asset.js`) that an agent
writes and edits with the file tools it already has. The `skap` CLI renders it from any angle, checks it against
a budget, plays its animations as contact sheets and exports it. A browser viewer shows a person the same file live,
with sliders for its params and notes they can pin on parts for the agent to read.

Agents already write three.js well, so there is no new modeling tool for them to learn and no Blender UI built for
human hands to drive. The asset file stays the source: a three.js game can import it directly and change its params at
runtime, and every other engine gets a GLB.

## Install

```bash
npm install
npx playwright install chromium
npm run build
```

Node 20 or newer. The CLI renders in headless Chromium: WebGL runs on the GPU through Metal on macOS and on SwiftShader
(the CPU) elsewhere, so it also runs on a server with no GPU. `npm link` puts `skap` on the PATH; otherwise use `node bin/skap.js`.

## A first asset

```bash
mkdir my-assets && cd my-assets
skap init                      # crate.asset.js, and AGENTS.md for the agent
skap render crate.asset.js --views front,right,top,iso
skap view crate.asset.js       # the live viewer, for you
```

`init` writes a starter crate and an `AGENTS.md` section that tells any coding agent in the folder how assets work and
which commands to run. Then ask the agent for what you want ("make a treasure chest with a lid that opens, under 3k
triangles"). It writes the file, renders it, looks at the PNGs, fixes what it sees and runs `check`. You watch it update
in the viewer, move the sliders, and pin notes such as "the lid is too thin here"; the agent reads them with
`skap feedback chest.asset.js` and closes them when they are fixed.

## The asset file

```js
import * as THREE from 'three';
import { canvasTexture } from 'skap/kit';

// The header: a plain literal, so engines and tools read it without running the file.
export const asset = {
  format: 1,
  type: 'prop',          // prop character creature vehicle weapon building foliage terrain effect part, or your own
  name: 'Treasure chest',
  tags: ['dungeon', 'loot'],
  budget: { triangles: 3000, materials: 3, texture: 1024 },   // check warns when over
  lods: [0.5, 0.2],                                           // LOD triangle ratios for export
};

// Each param is a slider in the viewer and an argument a game can pass.
export const params = {
  width: { type: 'number', default: 0.9, min: 0.4, max: 2, step: 0.05 },
  wood: { type: 'color', default: '#8a5a30' },
  gold: true,
};

export default function build({ width, wood, gold }) {
  // Any three.js: return an Object3D or a BufferGeometry. Metres, Y up, standing on y = 0.
}

// Named animations. Each one starts from the rest pose that build() made.
export const clips = {
  open: { duration: 1.2, animate(root, t, params) { root.getObjectByName('lid-hinge').rotation.x = -1.8 * Math.min(t / 1.2, 1); } },
};
```

An asset can import `three`, `three/addons/…`, `three-bvh-csg`, `three-mesh-bvh`, `manifold-3d`, `skap/kit` and
plain `.js` helper files from its own folder. `skap/kit` has the pieces game assets need beyond three.js:

- `canvasTexture(size, draw)`: a texture drawn on a canvas, in the right colour space.
- `skeleton(spec)`: bones from a tree of names and joint positions.
- `skin(geometry, rig, { only })`: smooth automatic weights by distance to the bones.
- `skinParts([{ geometry, bone, color }], rig)`: rigid parts that each follow one bone, for blocky characters.

The full guide an agent reads is [templates/AGENTS.md](templates/AGENTS.md).

### Status

Every asset is `ok`, `warn` or `broken`:

- **broken**: it will not load. The file does not parse, imports something it may not, has no valid header or no
  `build`, `build` throws, or the geometry has NaN positions, bad indices or a bad skin.
- **warn**: it loads, but something is off, such as being over budget, a textured mesh without UVs, a base that is not
  at y = 0, a size far from real-world scale, or a `part` that is not watertight.
- **ok**: none of the above. Notes (a pivot off centre, a texture that is not a power of two, unnamed parts) do not
  change the status.

## Commands

| Command | What it does |
| --- | --- |
| `skap render a.asset.js --views front,right,top,iso` | Renders views into one PNG. Axis views are orthographic over a metric grid. `--mode shaded\|wire\|normals\|clay\|uv`, `--clip walk --t 0.4`, `--lod 1`, `--bones`, `--set width=1.2` |
| `skap check a.asset.js` | Status, the part tree, totals against the budget (triangles, draw calls, materials, texture memory, bones), pivot, LODs, clips and every problem |
| `skap animate a.asset.js --clip walk --frames 12` | A contact sheet of the clip; `--video` also writes an MP4 (ffmpeg on PATH or `ffmpeg-static`) |
| `skap export a.asset.js --format glb` | GLB in metres with clips, skins, embedded textures and LODs (`<part>_LOD0`, `_LOD1`… in a group) |
| `skap export a.asset.js --format module` | One ES module with the asset, its helpers, the kit and the runtime bundled in, plus a `.d.ts` typed from its params and clips |
| `skap export a.asset.js --format stl` | STL in millimetres, Z up, with a watertight check; `--parts lid,body` for some parts |
| `skap manifest [folder]` | Checks every `*.asset.js` under the folder and writes `assets.manifest.json` and `thumbs/` |
| `skap feedback a.asset.js` | The person's open notes; `--done 2 --reply "rounded the lid"` closes one |
| `skap view [file or folder]` | The live viewer. It reloads on every save of the asset's files |

Commands print a few lines of text with the paths of the images to look at, so an agent reads them like any other tool
output. While a viewer is running on the folder, CLI commands use its warm renderer and take about a second; otherwise each one
starts headless Chromium for itself, which adds a few seconds.

## Using assets in a game

### A three.js game

Import the asset file and load it with the runtime. Params are plain arguments and clips can be posed directly or
baked into `AnimationClip`s for a mixer.

```js
import { loadSafe } from 'skap/runtime';

const chest = await loadSafe(() => import('./assets/chest.asset.js'), { width: 1.2, gold: false });
scene.add(chest.root);                 // a red placeholder box when the asset is broken
if (chest.status !== 'ok') console.warn(chest.problems);

if (chest.asset) {
  chest.asset.pose('open', 0.6);       // the pose at any time in the clip
  const mixer = new THREE.AnimationMixer(chest.root);   // or keyframes for a mixer
  mixer.clipAction(chest.asset.bake(['open'])[0]).play();
}
```

`load()` is the same but throws an `AssetError` with the problems instead of returning a placeholder. Both run the same
build-time checks the CLI does (header, params, NaN geometry, index ranges, skin weights), which are cheap enough to run
at load.

For a project that does not install skap, `export --format module` writes `chest.module.js` and `chest.module.d.ts`:

```js
import { create } from './chest.module.js';
const chest = await create({ width: 1.2 });
scene.add(chest.root);
```

### Any other engine

Export a GLB. Clips become glTF animations under their names, skinned meshes keep their skeleton, canvas textures are
embedded as PNGs and LODs are separate meshes named the way Unity's LOD import expects. The header (type, name, tags,
param values) travels in the GLB's `extras.skap`.

### An asset library

`skap manifest assets/` writes `assets/assets.manifest.json`: every asset's path, status, type, name, tags,
problems, params, clips, triangle count, size, thumbnail and a sha256 over its source files. An engine or editor can
list assets by type, show the broken ones with their reason, and tell when an asset changed since the manifest was made.

## The viewer

`skap view` serves a page with the asset in the middle, its part tree on the left and its params, header, status
and notes on the right. You can orbit, switch views and shading modes (the UV mode puts a numbered checker on the
texture coordinates, which shows stretching and seams), play clips on a timeline, show bones, step through LODs, measure
between two points and download GLB, STL or OBJ. Moving a slider rebuilds the asset at once and saves only the values
you changed to `<asset>.params.json`, which the CLI and the agent use too. Notes are pinned to a part with a screenshot
and saved in `<asset>.feedback.md`.

## CSG and printable parts

`three-bvh-csg` is quick and fine for game assets, but its results have open edges, so an STL made from it will not
print cleanly. For a part to print, build it with `manifold-3d`, mark it `type: 'part'` and check that
`skap export --format stl` reports it watertight. [examples/cad/gears.asset.js](examples/cad/gears.asset.js) is
an example. CAD-style parts can use `units: 'mm'` in the header and are scaled to metres when loaded.

## Examples

```bash
skap view examples
```

- [examples/props/chest.asset.js](examples/props/chest.asset.js): a textured treasure chest with an `open` clip, LODs and a budget
- [examples/characters/knight.asset.js](examples/characters/knight.asset.js): a rigged low-poly knight with `idle` and `walk` clips
- [examples/props/chair.asset.js](examples/props/chair.asset.js): a chair with a triangle and material budget
- [examples/cad/gears.asset.js](examples/cad/gears.asset.js) and [examples/cad/bracket.asset.js](examples/cad/bracket.asset.js): printable parts in millimetres

The chest and the knight were built by coding agents working only from `templates/AGENTS.md` and the CLI.

## Environment

| Variable | Use |
| --- | --- |
| `SKAP_PASSWORD` | Required when the viewer listens on anything but loopback (`--host 0.0.0.0`). The viewer will not start off loopback without it. Sign in on the page, or send `Authorization: Bearer <password>` |
| `SKAP_GL` | WebGL backend for headless Chromium: `auto` (default: Metal on macOS, SwiftShader elsewhere), `metal`, `vulkan`, `gl` or `swiftshader` |
| `SKAP_TIMEOUT_MS` | How long one render call may run before its page is closed (default 60000), for assets stuck in a loop |
| `SKAP_NO_WARM` | Set it to make CLI commands start their own renderer instead of using a running viewer's |

On loopback the viewer refuses requests with other Host names (DNS rebinding) and only accepts writes that carry its own
header, so other web pages cannot change your files through it.

## Development

```bash
npm run build      # viewer pages (dist/app), runtime and kit (dist/lib), types (dist/types)
npm run typecheck
npm test           # unit tests and end-to-end tests through headless Chromium
```

[PLAN.md](PLAN.md) has the design and the decisions behind it.

## License

Apache 2.0: see [LICENSE](LICENSE).
