// CharacterBody3D cases, one lane each along Z: riders on moving platforms, a body in the air, a ledge corner, a step,
// a crate on a slow lift, stairs, a one-piece level, a character riding a character, and script fields that share
// names with engine state.
import { node, Node3D, StaticBody3D, RigidBody3D, CollisionShape3D, MeshInstance3D, Camera3D, DirectionalLight3D } from 'draum';
import * as THREE from 'three';
import { Mover, Rider, Runner, Door, Busy, Thruster } from '../scripts/character.js';

const capsule = () => [
  node(CollisionShape3D, { shape: 'capsule', radius: 0.4, height: 1.8 }),
  node(MeshInstance3D, { mesh: new THREE.CapsuleGeometry(0.4, 1.0) }),
];
const smallCapsule = () => [
  node(CollisionShape3D, { shape: 'capsule', radius: 0.3, height: 1.8 }),
  node(MeshInstance3D, { mesh: new THREE.CapsuleGeometry(0.3, 1.2) }),
];
const cylinder = () => [
  node(CollisionShape3D, { shape: 'cylinder', radius: 0.4, height: 1.8 }),
  node(MeshInstance3D, { mesh: new THREE.CylinderGeometry(0.4, 0.4, 1.8) }),
];
const slab = (w, h, d) => [
  node(CollisionShape3D, { shape: 'box', size: [w, h, d] }),
  node(MeshInstance3D, { mesh: new THREE.BoxGeometry(w, h, d) }),
];
/** Five steps of `tread` × `rise` from x = 1, then a 4 m landing, and a rider with stepHeight 0.3 in front. */
const stairs = (z, tread, rise, name, shape) => [
  ...[0, 1, 2, 3, 4].map((i) => node(StaticBody3D, { name: `${name}Step${i}`, position: [1 + tread * (i + 0.5), (rise * (i + 1)) / 2, z] }, slab(tread, rise * (i + 1), 2.4))),
  node(StaticBody3D, { name: `${name}Landing`, position: [1 + tread * 5 + 2, (rise * 5) / 2, z] }, slab(4, rise * 5, 2.4)),
  node(Rider, { name, position: [-0.5, 0.95, z], stepHeight: 0.3 }, shape()),
];

export default node(Node3D, { name: 'Characters' }, [
  node(StaticBody3D, { name: 'Floor', position: [0, -0.5, 30] }, slab(80, 1, 80)),

  // Lifts 2 m up that slide 4 m along X: a capsule rider and a cylinder rider.
  node(Mover, { name: 'LiftA', position: [0, 2, 0], travel: [4, 0, 0] }, slab(3, 0.5, 2.4)),
  node(Rider, { name: 'CapsuleRider', position: [0, 3.2, 0] }, capsule()),
  node(Mover, { name: 'LiftB', position: [0, 2, 5], travel: [4, 0, 0] }, slab(3, 0.5, 2.4)),
  node(Rider, { name: 'CylinderRider', position: [0, 3.2, 5] }, cylinder()),

  // An elevator going 3 m up and down.
  node(Mover, { name: 'Elevator', position: [0, 2, 10], travel: [0, 3, 0] }, slab(3, 0.5, 2.4)),
  node(Rider, { name: 'ElevatorRider', position: [0, 3.2, 10] }, capsule()),

  // A turntable, 1 rad/s, with a rider 2 m from its middle.
  node(Mover, { name: 'Turntable', position: [0, 2, 16], spin: 1 }, slab(6, 0.5, 6)),
  node(Rider, { name: 'TurntableRider', position: [2, 3.2, 16] }, capsule()),

  // A body whose feet are 1 m above the floor, standing still.
  node(Rider, { name: 'Faller', position: [0, 1.9, 22] }, capsule()),

  // A capsule that drops onto a ledge's corner running right: the contact is steeper than floorMaxAngle.
  node(StaticBody3D, { name: 'Ledge', position: [3, 1.3, 27] }, slab(6, 0.6, 2.4)),
  node(Runner, { name: 'Hooked', position: [-0.5, 2.2, 27], stepHeight: 0.5 }, capsule()),

  // A 0.3 m step in front of a runner that cannot climb it until stepHeight is set.
  node(StaticBody3D, { name: 'Step', position: [2, 0.15, 32] }, slab(2, 0.3, 2.4)),
  node(Rider, { name: 'Climber', position: [0, 0.95, 32] }, capsule()),

  // A crate on a lift slow enough for friction to hold it.
  node(Mover, { name: 'LiftC', position: [0, 2, 37], travel: [4, 0, 0], period: 8 }, slab(3, 0.5, 2.4)),
  node(RigidBody3D, { name: 'Crate', position: [0.5, 2.6, 37] }, slab(0.6, 0.6, 0.6)),

  // Stairs: 0.3 m treads with 0.2 m rises for a 0.4 m capsule, 0.28 m treads with 0.18 m rises for a 0.3 m one.
  ...stairs(42, 0.3, 0.2, 'StairClimber', capsule),
  ...stairs(46, 0.28, 0.18, 'SmallStairClimber', smallCapsule),

  // A one-piece level 1 m up, off to the side: floor and wall in one trimesh, and a runner pushing into the wall.
  node(StaticBody3D, { name: 'Level', position: [30, 1, 51] }, [
    node(MeshInstance3D, { name: 'LevelFloor', position: [0, -0.5, 0], mesh: new THREE.BoxGeometry(20, 1, 20) }),
    node(MeshInstance3D, { name: 'LevelWall', position: [3.5, 2, 0], mesh: new THREE.BoxGeometry(1, 4, 20) }),
    node(CollisionShape3D, { shape: 'trimesh', fit: true }),
  ]),
  node(Rider, { name: 'WallPusher', position: [31.5, 1.95, 51] }, capsule()),

  // A box character that walks with a capsule character standing on it.
  node(Rider, { name: 'Cart', position: [-10, 0.52, 56] }, [node(CollisionShape3D, { shape: 'box', size: [2, 1, 2] }), node(MeshInstance3D, { mesh: new THREE.BoxGeometry(2, 1, 2) })]),
  node(Rider, { name: 'CartRider', position: [-10, 1.95, 56] }, capsule()),

  // Script fields named like engine state: a door with target and moving, a runner, a crate with its own force.
  node(Door, { name: 'Door', position: [-10, 1, 61], target: [-10, 3, 61], moving: true }, slab(2, 2, 0.2)),
  node(Busy, { name: 'Busy', position: [-13, 0.95, 61] }, capsule()),
  node(Thruster, { name: 'Thruster', position: [-16, 0.31, 64] }, slab(0.6, 0.6, 0.6)),

  node(DirectionalLight3D, { rotation: [-0.8, 0.4, 0] }),
  node(Camera3D, { name: 'Cam', position: [10, 22, 84], rotation: [-0.5, 0, 0] }),
]);
