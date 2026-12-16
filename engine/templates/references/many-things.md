# Many things: crowds, bullets, foliage

This covers `MultiMesh3D`, which draws thousands of copies of one asset from typed arrays, and `SpatialGrid`, which
finds neighbours among them. Assets themselves are in assets.md; real bodies for the few things that need physics are
in physics.md; measuring the cost is in cli.md (`run` and `run --frames`).

## When to use it

Nodes are cheap but not free: a few hundred bodies are fine, thousands are not. For thousands of copies of one asset
use one `MultiMesh3D` and loop over its typed arrays in a script:

```js
import { MultiMesh3D, SpatialGrid } from 'draum';

export class Horde extends MultiMesh3D {        // node(Horde, { src: 'assets/zombie.asset.js', count: 2000 })
  ready() {
    this.grid = new SpatialGrid(2);
    for (let i = 0; i < this.count; i++) {
      this.set(i, { position: [this.tree.random.randfRange(-50, 50), 0, this.tree.random.randfRange(-50, 50)] });
      this.play(i, 'walk', this.tree.random.randf());     // skinned clips, per instance
    }
  }
  physicsProcess(dt) {
    const P = this.positions;                           // x, y, z per instance; also rotations, scales, colors
    this.grid.clear();
    for (let i = 0; i < this.count; i++) if (this.active[i]) this.grid.insert(i, P[i * 3], P[i * 3 + 2]);
    // move each one; neighbours within 1.5 m:
    // this.grid.query(x, z, 1.5, (j, d2) => { if (j !== i) push(i, j, Math.sqrt(d2)); })
  }
}
```

## Props

`src`, `params` and `materials` (as an `Asset` takes them), `count` (100 by default), `shadows` (true), `cull` (true:
instances outside the camera are skipped one by one) and `fps` (30: how often skinned clips are sampled). `count` and
`materials` are read when the node enters the tree (scripts.md, "Fields").

## The arrays

By instance index:

- `positions`, `rotations` (Euler XYZ, radians) and `scales`: 3 numbers each, local to the node. To compare a
  position with another node's `globalPosition`, keep the node and its parents untransformed, or convert it with
  `this.localToWorld(new THREE.Vector3(P[i*3], P[i*3+1], P[i*3+2]))`.
- `colors`: a tint, 3 numbers, 1 1 1 at first.
- `active`: 0 hides one (a pool for bullets).
- `clip` (an index into `clips`, -1 for the rest pose), `time` (seconds into the clip; it advances by itself) and
  `speed` (1 at first; 2 is double speed, 0 holds the frame, negative plays backwards); `durations` and `loops`
  describe each clip.

Every array is read again each frame, so writing an element is all it takes. `set(i, { position, rotation, scale,
color })` writes one instance and `play(i, clip, t)` starts a clip; instances on the same frame share one pose. A
script field named like one of the arrays is an error.

Only skinned meshes (the ones skap's `skin` and `skinParts` make) follow clips. Every other mesh is merged in its
rest pose, so a rigid asset's clips (a coin's spin, a lid that opens) do not move, and `play` on one gives no error:
turn and move rigid instances through `rotations` and `positions`.

## SpatialGrid

`new SpatialGrid(cellSize)`: each tick `clear()`, `insert(i, x, z)` every item, then `query(x, z, r, fn)` calls
`fn(index, distanceSquared)` for each item within r (the item at x, z itself included, so skip it), stops when fn
returns false, and returns how many it passed. Pick a cell size near the query radius.

## No physics

Instances have no physics or signals: check hits with distances or the grid, and use real bodies for the few things
that need them. Measure: `draum run` prints the cost per tick and `draum run --frames` the cost of drawing.
