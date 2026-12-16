# Physics: bodies, characters, areas and queries

This covers the physics nodes (static, animatable, rigid and character bodies, areas, collision shapes, rays), layers
and masks, characters on slopes, steps and moving platforms, pushing rigid bodies, and the physics queries. Physics is
Rapier's deterministic build, stepped once per tick between `physicsProcess` and `process` (scripts.md). The other
node types are in nodes.md.

Contents: The physics nodes · Shapes · Layers and masks · Characters · Moving platforms · Pushing rigid bodies ·
Rigid bodies · Areas · Queries and rays

## The physics nodes

| Node | Fields and methods |
|---|---|
| `StaticBody3D` | does not move (ground, walls) |
| `AnimatableBody3D` | moved by setting its position or rotation in `physicsProcess` (lifts, moving platforms); pushes rigid bodies, carries characters standing on it, and passes through a character it runs into unless that character calls `moveAndSlide()` with `velocity` zero (adding gravity on the floor makes it nonzero) |
| `RigidBody3D` | simulated: `mass gravityScale linearDamp angularDamp lockRotation ccd canSleep`, `linearVelocity angularVelocity`, `applyCentralImpulse(v) applyImpulse(v, at) applyTorqueImpulse(v) applyCentralForce(v) applyTorque(v)`, `sleeping`; `contactMonitor: true` gives it signals `bodyEntered bodyExited` (with the other body) |
| `CharacterBody3D` | moved by code: `velocity`, `moveAndSlide()`, `isOnFloor() isOnWall() isOnCeiling() getFloorNormal() getFloorCollider() getPlatformVelocity() getSlideCollisionCount() getSlideCollision(i)` (`{ collider, normal, position }`), `upDirection floorMaxAngle floorSnapLength stepHeight platformOnLeave` |
| `Area3D` | a trigger: signals `bodyEntered bodyExited areaEntered areaExited` (with the other node), `getOverlappingBodies() getOverlappingAreas() overlapsBody(b)` |
| `CollisionShape3D` | the shape of the body it is a direct child of: `shape` ('box' with `size`, 'sphere' with `radius`, 'capsule' and 'cylinder' with `radius height`, 'convex' and 'trimesh' from meshes), `fit: true` to size it from the body's meshes (or `fit: 'NodeName'`), `disabled` |
| `RayCast3D` | `targetPosition` (local, default `[0, -1, 0]`), `mask enabled excludeParent collideWithAreas`, `isColliding() getCollider() getCollisionPoint() getCollisionNormal() getCollisionDistance() forceRaycastUpdate()` |

Every body and area also has `layer mask friction bounce`. Vectors it takes (`velocity = [0, 5, 0]`, impulses, `at`)
are `[x, y, z]`, `{ x, y, z }` or a Vector3; the ones it gives are Vector3s.

## Shapes

- Every body needs at least one `CollisionShape3D` as a direct child. A `CharacterBody3D`'s `moveAndSlide()` uses
  only the first, so give a character one.
- Bodies sit where their node is. A collider's given and fitted sizes, and its 'convex' and 'trimesh' shapes, take
  the node's world scale; a size left out keeps its default (a 1 m box, radius 0.5, height 2) at any scale.
- A shape's fields can change while the game runs: a new `shape`, `size` (also `size[1] = 2`), `radius`, `height` or
  `fit`, a move, turn or scale of the shape node, and `disabled` rebuild its collider in the next physics step. A
  switched-off shape (a trapdoor, a hitbox) reports what it touched as leaving; a RigidBody3D with every shape off
  keeps its mass and falls through everything.
- `fit` sizes the shape from meshes when the collider is built: changing `fit` rebuilds it, but changing the fitted
  mesh's own geometry afterwards does not. Set `fit` again (or a size) after such a change.

## Layers and masks

`layer` is the layers a body is on (bits, 1 by default; 16 layers, `1` to `1 << 15`) and `mask` the layers it collides
with (all by default). Two bodies touch when each one's mask has a bit of the other's layer: enemies with
`layer: 2, mask: 1 | 4` hit the world (layer 1) and the player (layer 4) but pass through each other. A
`CharacterBody3D`'s `moveAndSlide()` stops at every body on a layer in its own mask, whatever that body's mask is,
unless that body has `mask: 0`. Areas and rays use masks too.

## Characters

A `CharacterBody3D` moves only when its script calls `moveAndSlide()`. Each call works out floor, wall and ceiling
anew (also standing still and after a teleport), takes the part of `velocity` that pushes into them away, and keeps
the body on the floor down slopes and steps: while it was on the floor and is not moving up, it snaps down to the floor
up to `floorSnapLength` (0.1 m; 0 turns it off). `stepHeight` (0 by default) lets it walk up steps that high; a
capsule needs a free tread of about two thirds of its radius to step (0.27 m for a 0.4 m radius on 0.2 m risers). Its
round bottom also climbs edges up to about a third of its radius (0.13 m for 0.4 m) or about 0.07 m above
`stepHeight`, whichever is higher, so make a ledge the player must jump onto clearly higher than that.

```js
physicsProcess(dt) {
  this.velocity.x = Input.getAxis('left', 'right') * this.speed;
  this.velocity.z = 0;   // set every axis every tick: velocity carries over, and a slide can turn it sideways
  if (this.isOnFloor()) this.velocity.y = Input.isActionJustPressed('jump') ? this.jumpSpeed : 0;
  else this.velocity.y += this.tree.gravity * dt;
  this.moveAndSlide();
}
```

The body's origin is the capsule's centre. A model that stands on its own y = 0 goes half the capsule down
(`position: [0, -0.9, 0]` for a 1.8 m capsule).

## Moving platforms

A character standing on an `AnimatableBody3D` (or on another character) is carried by it in every tick in which the
character calls `moveAndSlide()`; scripts need no raycasts or offsets for that. `getFloorCollider()` is the body under
it and `getPlatformVelocity()` that floor's velocity. When it leaves the floor, `platformOnLeave` decides what happens
to its velocity: `'addVelocity'` (the default) adds the floor's velocity, so a jump off a rising lift goes higher and
one off a sinking lift stays low; `'addUpwardVelocity'` adds it without the downward part; `'doNothing'` adds nothing.

## Pushing rigid bodies

`moveAndSlide()` stops at a RigidBody3D and does not push it. Push the ones it ran into after the move:

```js
// test/fixtures/docs/push/scripts/pusher.js
import { CharacterBody3D, RigidBody3D, Input } from 'draum';

export class Pusher extends CharacterBody3D {
  speed = 4;
  pushForce = 40;

  physicsProcess(dt) {
    this.velocity.x = Input.getAxis('left', 'right') * this.speed;
    this.velocity.z = 0;
    if (this.isOnFloor()) this.velocity.y = 0;
    else this.velocity.y += this.tree.gravity * dt;
    this.moveAndSlide();
    // moveAndSlide does not push rigid bodies: push the ones it ran into
    for (let i = 0; i < this.getSlideCollisionCount(); i++) {
      const c = this.getSlideCollision(i);
      if (c.collider instanceof RigidBody3D) c.collider.applyCentralImpulse(c.normal.clone().multiplyScalar(-this.pushForce * dt));
    }
  }
}
```

A collision's `normal` points toward the character, so `-normal` is the way into the crate. The push has to beat the
crate's friction: with `pushForce = 8` the 2 kg crate of this fixture does not move, with 40 it slides 6 m in 2 s.

## Rigid bodies

- `applyCentralImpulse(v)` and `applyImpulse(v, at)` change the velocity at once; `at` is a point in world space
  (`this.globalPosition` plus an offset), not one relative to the body. `applyCentralForce(v)` and `applyTorque(v)`
  push for this tick only, so call them every tick for a steady force.
- Every field can change while the game runs and counts from the next physics step: `mass`, `gravityScale` (0 stops
  it falling), `linearDamp`, `angularDamp`, `lockRotation`, `ccd`, `canSleep` and `contactMonitor` (turned on, it
  reports what the body touches already). Setting `linearVelocity` or the node's position moves it.
- `contactMonitor: true` gives `bodyEntered` and `bodyExited` with the other body.

## Areas

An area reports what enters and leaves it. It follows its node, so it can ride on a player, and it does not report the
body it belongs to. It reports what it overlaps at the start too, ground included: put the player on a layer nothing
else uses (`layer: 4`) and give a pickup `mask: 4`, so only the player counts.

```js
export class Coin extends Area3D {
  ready() {
    this.on('bodyEntered', (body) => {
      if (body.name !== 'Player') return;
      this.queueFree();
      body.collect();
    });
  }
}
```

## Queries and rays

- `tree.physics.raycast(from, to, { mask, exclude: [nodes], areas })` → `{ node, point, normal, distance }` or null.
  `areas: true` hits areas too.
- `tree.physics.overlapSphere(center, radius, { mask, areas })` → the bodies in the sphere, and the areas with
  `areas: true`.
- `from`, `to` and `center` are `[x, y, z]`, `{ x, y, z }` or Vector3s.
- Queries see bodies where the last physics step left them: in a scene's `ready()` and its first `physicsProcess`
  they find none of that scene's bodies, and a body added or moved since the last step shows up once the next step
  has run (in that tick's `process()`).
- A `RayCast3D` node casts from itself to `targetPosition` (in its own space) the first time it is asked in a tick;
  `forceRaycastUpdate()` casts again now. It ignores the bodies it is inside of unless `excludeParent: false`.
- The Rapier world is `tree.physics.world` (`@dimforge/rapier3d-compat`), for what the nodes do not cover.
