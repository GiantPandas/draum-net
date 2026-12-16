# Shaders: materials and screen effects

This covers shader files: the header and params schema, the default export and `update()`, three ways to write one
(a ShaderMaterial of its own, a material that extends `base`, a screen pass), how nodes use them, what breaks a
shader and what `check` and `see` show about one. MeshInstance3D's literal materials are in nodes.md; Asset and
MultiMesh3D parts are in assets.md and many-things.md.

Contents: The file · Params · The build's arguments · update() · A material of its own · A material that extends base ·
A screen shader · Using them · Broken shaders · Checking and looking

## The file

A shader is a file `shaders/<name>.shader.js`: three.js shader code with a literal header and a params schema in
front. Kind `'material'` makes the material a mesh or an asset's part draws with. Kind `'screen'` is a pass over the
whole frame, drawn by a `ScreenEffect` node.

```js
export const shader = { format: 1, kind: 'material', name: 'Water', tags: ['water'] };
export const params = { speed: { type: 'number', default: 1, min: 0, max: 4, step: 0.1, label: 'Speed' } };
export default function material(p, { time, base, texture, resolution }) { … }   // returns the material, or the pass
export function update(material, p, { time, dt }) { … }                          // optional
```

`shader` is a plain literal (no variables or calls) with `format: 1`, `kind` and `name`; `tags`, `description`,
`author` and `license` are optional.

## Params

`params` is optional; keep it a plain literal too, so the studio can show its controls without running the file.
Every spec takes `default` and an optional `label`:

| Type | Spec | What the build gets in `p` |
|---|---|---|
| `number` `int` | `min max step` | a number, clamped to min and max; an int is rounded |
| `boolean` | | true or false |
| `color` | default `'#rrggbb'` | the string: `new THREE.Color(p.deep)` |
| `select` | `options: ['soft', 'hard']` | one of the options |
| `string` | | the string |
| `vec2` `vec3` `vec4` | default `[x, y, z]`; `min max step` apply to each number | an array: `new THREE.Vector3(...p.sun)` |
| `texture` | default an image in the game folder (`'textures/sand.png'`) or null | a THREE.Texture (sRGB), or null |

A bare default is a shorthand: `0.2` is a number, `true` a boolean, `'#ff8800'` a color, `'text'` a string and
`[1, 0]` a vec2. A value of the wrong type gets the default.

## The build's arguments

The default export's second argument:

- `time`: `{ value }`, game time in seconds, one uniform shared by every shader. Put it in the uniforms as it is
  (`uTime: time`). It follows the game, so `see`, playtests and the studio show the same frame at the same time.
- `base`: a copy of the material the shader replaces: the MeshInstance3D's `material` (a grey MeshStandardMaterial when
  it has none) or the asset part's own material. null in a screen shader.
- `texture(path)`: an image of the game folder as a THREE.Texture (sRGB, shared with every use of that path: clone it
  before changing its repeat or filters).
- `resolution`: `{ value: Vector2 }`, the drawing buffer's size in pixels.

The default export runs once for each set of params and base material, and every node that draws with those shares
the material it returns. Make nodes differ through `params`, or in GLSL from `modelMatrix` (`modelMatrix[3].xyz` is
the mesh's world position; a MultiMesh3D's instances all share one). `Math.random` in the default export and in
`update` is seeded, so runs repeat.

## update()

`update(material, p, { time, dt })` runs before each frame, once for each tick since the frame before, with
`time.value` that tick's time (`time` is the same `{ value }` uniform the default export gets) and `dt` the tick's
length in seconds (once with `dt` 0 when no tick ran). `material` is what the default export returned (a screen
shader's is the pass's ShaderMaterial). Use it for values that add up over time; a value that is a function of time
is simpler in GLSL from `uTime`.

## A material of its own

A `THREE.ShaderMaterial` draws what its GLSL says:

```js
// shaders/water.shader.js
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Water', tags: ['water'] };
export const params = {
  deep: { type: 'color', default: '#1d5d96', label: 'Deep' },
  crest: { type: 'color', default: '#5ec2e6', label: 'Crests' },
  height: { type: 'number', default: 0.35, min: 0, max: 1.5, step: 0.05, label: 'Wave height (m)' },
  speed: { type: 'number', default: 1, min: 0, max: 4, step: 0.1 },
};

export default function material(p, { time }) {
  return new THREE.ShaderMaterial({
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uTime: time,
      uDeep: { value: new THREE.Color(p.deep) },
      uCrest: { value: new THREE.Color(p.crest) },
      uHeight: { value: p.height },
      uSpeed: { value: p.speed },
    },
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      uniform float uTime;
      uniform float uHeight;
      uniform float uSpeed;
      varying float vWave;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWave = sin(world.x * 0.9 + uTime * uSpeed) * sin(world.z * 0.6 - uTime * uSpeed * 0.7);
        world.y += vWave * uHeight;
        vec4 mvPosition = viewMatrix * world;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform vec3 uDeep;
      uniform vec3 uCrest;
      varying float vWave;
      void main() {
        gl_FragColor = vec4(mix(uDeep, uCrest, smoothstep(-0.8, 0.8, vWave)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}
```

It gets no lights, shadows, skinning or instancing unless its GLSL adds them. Fog needs `fog: true`, three's fog
uniforms and the four fog chunks, as here. End the fragment shader with `#include <tonemapping_fragment>` and
`#include <colorspace_fragment>`: a `THREE.Color` holds linear values, and without the two chunks its colour draws much
darker than the same colour on three's own materials.

## A material that extends base

Clone the material it replaces and change its GLSL in `onBeforeCompile`:

```js
// shaders/coin-shine.shader.js
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Coin shine' };
export const params = {
  glow: { type: 'color', default: '#ffc94d' },
  every: { type: 'number', default: 2.2, min: 0.5, max: 8, step: 0.1, label: 'Glint every (s)' },
};

export default function material(p, { time, base }) {
  const m = base.clone();
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.uniforms.uGlow = { value: new THREE.Color(p.glow) };
    s.uniforms.uEvery = { value: p.every };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vAcross;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvAcross = position.x + position.y;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform vec3 uGlow;\nuniform float uEvery;\nvarying float vAcross;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          float since = fract(uTime / uEvery) * uEvery;   // seconds since the last glint
          totalEmissiveRadiance += uGlow * 2.5 * smoothstep(0.12, 0.0, abs(vAcross - (since * 2.0 - 1.0)));
        }`,
      );
  };
  return m;
}
```

The clone keeps everything three's material does: lights, shadows, fog, maps, skinning, and MultiMesh3D's instancing.
Extend `base` on lit surfaces, on skinned assets and on crowds. A ShaderMaterial of its own on a skinned part does not
animate, and on a MultiMesh3D it draws every instance in one place. Useful places in three's materials: declarations
go after `#include <common>` (vertex and fragment); after `#include <begin_vertex>`, `transformed` is the vertex's
local position (change it to move the vertex); after `#include <map_fragment>`, `diffuseColor` is the colour with its
texture; after `#include <emissivemap_fragment>`, add light to `totalEmissiveRadiance`. Put uniforms on `s.uniforms`,
and wrap added statements in `{ }` so their names do not clash with three's.

## A screen shader

A screen shader returns what three's ShaderPass takes, `{ uniforms, vertexShader, fragmentShader, defines }`, all
but `fragmentShader` optional:

```js
// shaders/vignette.shader.js
import * as THREE from 'three';

export const shader = { format: 1, kind: 'screen', name: 'Vignette' };
export const params = {
  strength: { type: 'number', default: 0.55, min: 0, max: 1, step: 0.05 },
  tint: { type: 'color', default: '#0b1020' },
};

export default function pass(p) {
  return {
    uniforms: {
      uStrength: { value: p.strength },
      uTint: { value: new THREE.Color(p.tint).convertLinearToSRGB() },
    },
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform float uStrength;
      uniform vec3 uTint;
      varying vec2 vUv;
      void main() {
        vec4 c = texture2D(tDiffuse, vUv);
        float d = length((vUv - 0.5) * vec2(1.6, 1.0)) * 1.2;
        gl_FragColor = vec4(mix(c.rgb, uTint, uStrength * smoothstep(0.6, 1.1, d)), c.a);
      }`,
  };
}
```

`tDiffuse` is the frame so far; it is added when the uniforms leave it out. With no `vertexShader`, the default one
gives `varying vec2 vUv`. The frame is already tone mapped and in display colours: add no tonemapping or colorspace
chunks, and turn colour params into display colours with `.convertLinearToSRGB()`. For sizes in pixels use
`resolution` (`uResolution: resolution`).

## Using them

```js
// the mesh's material is the base; vertex waves need a mesh with segments
node(MeshInstance3D, { name: 'Water', mesh: { shape: 'plane', size: [60, 40], segments: 60 }, shader: 'shaders/water.shader.js', params: { speed: 2 } })
// a key is a part (mesh) name, else a material name, else '*' for every other part; each part's own material is its base
node(Asset, { src: 'assets/coin.asset.js', materials: { gold: { shader: 'shaders/coin-shine.shader.js', params: { every: 3 } } } })
node(MultiMesh3D, { src: 'assets/zombie.asset.js', count: 2000, materials: { '*': { shader: 'shaders/rot.shader.js' } } })
node(ScreenEffect, { name: 'Vignette', shader: 'shaders/vignette.shader.js', params: { strength: 0.7 }, order: 1 })
```

- Params resolve as the shader's defaults, then `<name>.params.json` beside the file (`shaders/water.params.json`, a
  JSON object of values), then the node's `params`. A name the shader does not have is a warning that lists its params.
- A MeshInstance3D's and a ScreenEffect's `shader` and `params` can change while the game runs: assigning either
  rebuilds it. Assign a new object (`this.params = { ...this.params, speed: 3 }`); changing a key in place does not
  rebuild. `material` stays the base, and `object.material` is the material drawn.
- An Asset's or MultiMesh3D's `materials` is read when the node enters the tree. A key that names no part or material
  is a warning that lists the asset's part and material names.
- Each new set of params builds another material, and a material that extends `base` compiles another program, so
  animate with `time` or `update()`, not by changing params every tick.
- Shaders load with the game, as assets do: name every shader in a `node()` call's props when a file loads (a scene,
  or the top level of a script). A shader first named once the game runs is an error.
- A shader of the wrong kind for its node (a screen shader on a mesh or an asset's part, a material shader on a
  ScreenEffect) is a broken use: that node draws the placeholder, the run warns with the `node()` call's file and
  line, and `draum check` fails:

  ```
  scenes/kinds.scene.js:5:3 Floor uses shaders/scanlines.shader.js, a 'screen' shader; a MeshInstance3D needs a 'material' shader (it is a pass over the frame: use it with node(ScreenEffect, { shader })); it draws as the placeholder
  ```
- Visible ScreenEffects run lowest `order` first, each on the frame the one before made; effects with the same `order`
  run in the order they entered the tree. Hide one (`visible = false`, or a hidden parent) to turn it off; with none
  visible the frame draws as usual. Each one is a draw over the whole frame.

## Broken shaders

A broken shader never stops the game. Its parts draw as a lit magenta and black checker (still skinned and
instanced), and a broken ScreenEffect lays a magenta checker over the frame. The run gets one warning with the file
and line:

```
warnings (1):
     0.00 s  shader shaders/badglsl.shader.js is broken: the fragment GLSL does not compile: 'glowLevel' : undeclared identifier in `vec3 c = vec3(0.5) * glowLevel;` (shaders/badglsl.shader.js:15); it draws as the placeholder (draum check shaders/badglsl.shader.js shows why)
```

A shader breaks when it loads or builds: a missing file, an import error, a header or params spec that is not valid, no
default export, a throw in the default export, a wrong return value, a texture that is not in the game folder, or a
uniform that is not `{ value }` (below). It also breaks when it is drawn: GLSL that does not compile (the line given is
the line of the `.shader.js` file), a throw in `update()`, and a draw three throws on, such as `lights: true` or
`fog: true` without three's uniforms for them. Every run draws each shader in use once off screen when it is first
used, so a plain `draum run` reports these too, as above; `draum check`, `draum see`, `draum run --frames` and the
studio's console report them as well.

Every uniform is `{ value }`, and its value is not undefined. A bare value and an undefined one break the shader:

```
shader shaders/bare.shader.js is broken: uniform "uSpeed" is a bare number; write uSpeed: { value: p.speed } (and 1 more: uTime) (shaders/bare.shader.js:10); it draws as the placeholder (draum check shaders/bare.shader.js shows why)
shader shaders/misspelt.shader.js is broken: uniform "uSpeed" has value undefined (params: speed, color; misspelt?) (shaders/misspelt.shader.js:11); it draws as the placeholder (draum check shaders/misspelt.shader.js shows why)
```

A texture uniform with `{ value: null }` is fine: the GLSL reads three's empty texture.

## Checking and looking

- `draum check` lists every shader file as ok, warn or broken with its first problem. A broken shader fails it.
- `draum check shaders/water.shader.js` checks one in full: each param's value and where it comes from, the uniforms,
  the compiled programs, builds with the defaults, with each number param at its min and at its max and as each scene
  uses it, the nodes that use it, and every problem with its line. It warns when a material is on skinned parts it does
  not skin or MultiMesh3D parts it does not instance, and when its preview draws nothing, has NaN pixels or (a screen
  shader) is one colour all over. Uses come from scenes and from `node()` calls in scripts, each named by its file
  and line, and each is checked: its kind, its params and its parts. A shader that two scripts use:

  ```
  shaders/bullet.shader.js: material "Bullet"
  status: broken
  params:
    color  color  #ffee66
  uniforms: only three's own for its material type
  programs (the GLSL WebGL compiled, after three's includes; the largest when several parts share a line):
    on a sphere: vertex 19.1 KB, fragment 16.8 KB
  builds: defaults ok, as scripts/gun.js:4:23 Bullet (MeshInstance3D) ok, as scripts/turret.js:8:19 Shell (Shell: MeshInstance3D) ok
  used by:
    scripts/gun.js:4:23 Bullet (MeshInstance3D)  params {"colour":"#ffffff"}
    scripts/gun.js:9:19 Flash (ScreenEffect)
    scripts/turret.js:8:19 Shell (Shell: MeshInstance3D)  params {"colr":"#ff0000"}
  preview: drew 22% of the frame on a sphere at 1 s, no NaN pixels (draum see shaders/bullet.shader.js shows it)
  problems:
    - warning: scripts/gun.js:4:23 Bullet (MeshInstance3D) gives it "colour", which is not a param of the shader (its params: color)
    - error: scripts/gun.js:9:19 Flash uses shaders/bullet.shader.js, a 'material' shader; a ScreenEffect needs a 'screen' shader
    - warning: scripts/turret.js:8:19 Shell (Shell: MeshInstance3D) gives it "colr", which is not a param of the shader (its params: color)
  ```
- `draum see shaders/water.shader.js --mesh plane --at 0,1,2 --params '{"speed": 2}'` draws it at those game times
  (1 s by default) under neutral lights, on `sphere` (the default), `plane` (4 × 4 m with 128 segments a side, for
  vertex waves), `box`, `knot` or an asset (`--mesh assets/knight.asset.js`: every material of the asset gets the
  shader, and its first clip plays). A screen shader is drawn over a test scene. Look at the image, then `draum see`
  the game to look at it in place.

