import { node, Node3D, StaticBody3D, RigidBody3D, CollisionShape3D, Camera3D, MeshInstance3D } from 'draum';
import { Strider, Watcher, Zone } from '../scripts/live.js';

const cube = (size = [1, 1, 1]) => node(CollisionShape3D, { shape: 'box', size });

// Bodies and shapes whose fields playtests/live.test.js changes while the game runs.
export default node(Node3D, { name: 'Live' }, [
  node(StaticBody3D, { name: 'Floor', position: [0, -0.5, 0] }, [cube([60, 1, 60])]),
  // gravityScale
  node(RigidBody3D, { name: 'Faller', position: [-8, 30, 0] }, [node(CollisionShape3D, { shape: 'sphere', radius: 0.5 })]),
  // lockRotation
  node(RigidBody3D, { name: 'Spinner', position: [-4, 5, 0], gravityScale: 0, angularVelocity: [0, 6, 0] }, [cube()]),
  // ccd: a small bullet
  node(RigidBody3D, { name: 'Fast', position: [10, 2, -1], gravityScale: 0 }, [node(CollisionShape3D, { shape: 'sphere', radius: 0.05 })]),
  // canSleep
  node(RigidBody3D, { name: 'Sleeper', position: [4, 0.5, 4] }, [cube()]),
  // contactMonitor
  node(Watcher, { name: 'Watcher', position: [8, 0.5, 4] }, [cube()]),
  // disabled: a trapdoor with a box on it, and a box held above it
  node(StaticBody3D, { name: 'Trapdoor', position: [0, 3, 8] }, [node(CollisionShape3D, { name: 'Hatch', shape: 'box', size: [2, 0.2, 2] })]),
  node(Watcher, { name: 'Crate1', position: [0, 3.6, 8], contactMonitor: true }, [cube()]),
  node(RigidBody3D, { name: 'Crate2', position: [0, 6, 8], gravityScale: 0 }, [cube()]),
  // size, position, shape, radius, height
  node(StaticBody3D, { name: 'Pad', position: [-8, 0, 8] }, [node(CollisionShape3D, { name: 'PadShape', shape: 'box', size: [2, 1, 2] })]),
  // an area with a body inside
  node(Zone, { name: 'Zone', position: [8, 3, -8] }, [node(CollisionShape3D, { name: 'ZoneShape', shape: 'box', size: [3, 3, 3] })]),
  node(RigidBody3D, { name: 'Visitor', position: [8, 3, -8], gravityScale: 0 }, [node(CollisionShape3D, { shape: 'sphere', radius: 0.3 })]),
  // fit: a shape sized to one of the body's meshes, then to the other
  node(StaticBody3D, { name: 'Plinth', position: [-12, 0, -8] }, [
    node(MeshInstance3D, { name: 'low', mesh: { shape: 'box', size: [1, 1, 1] }, position: [0, 0.5, 0] }),
    node(MeshInstance3D, { name: 'high', mesh: { shape: 'box', size: [1, 3, 1] }, position: [0, 1.5, 0] }),
    node(CollisionShape3D, { name: 'PlinthShape', shape: 'box', fit: 'low' }),
  ]),
  // bodies whose only shape is switched off: one on the floor, one from the start, a walking character
  node(RigidBody3D, { name: 'Ghost', position: [12, 0.5, 8] }, [node(CollisionShape3D, { name: 'GhostShape', shape: 'box', size: [1, 1, 1] })]),
  node(RigidBody3D, { name: 'Bare', position: [16, 3, 8] }, [node(CollisionShape3D, { shape: 'box', size: [1, 1, 1], disabled: true })]),
  node(Strider, { name: 'Strider', position: [-16, 1, 8] }, [node(CollisionShape3D, { name: 'StriderShape', shape: 'capsule', radius: 0.4, height: 1.8 })]),
  node(Camera3D, { position: [0, 12, 30], rotation: [-0.35, 0, 0] }),
]);
