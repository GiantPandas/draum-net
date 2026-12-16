import { node, Node3D, StaticBody3D, RigidBody3D, CollisionShape3D, MeshInstance3D, DirectionalLight3D, WorldEnvironment, Camera3D } from 'draum';
import { PusherProc, PusherPhys, Walker, Sensor } from '../scripts/probe2.js';
const box = { shape: 'box', size: [1, 1, 1] };
export default node(Node3D, { name: 'World' }, [
  node(WorldEnvironment, { background: ['#8ec5f0', '#e8f2fa'], ambientEnergy: 0.6 }),
  node(DirectionalLight3D, { energy: 2.6, rotation: [-0.9, 0.4, 0] }),
  node(Camera3D, { name: 'Cam', position: [0, 14, 10], rotation: [-0.95, 0, 0] }),
  node(StaticBody3D, { name: 'Ground', position: [0, -0.5, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [30, 1, 30] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [30, 1, 30] }, material: { color: '#6f9e5a' } }),
  ]),
  // lane z=-4: rigid pusher moved in process, a free crate in its way
  node(PusherProc, { name: 'PusherProc', position: [-6, 0.5, -4], gravityScale: 0 }, [ node(CollisionShape3D, { shape: 'box', size: [1, 1, 1] }), node(MeshInstance3D, { mesh: box, material: { color: '#d04a4a' } }) ]),
  node(RigidBody3D, { name: 'CrateA', position: [0, 0.5, -4] }, [ node(CollisionShape3D, { shape: 'box', size: [1, 1, 1] }), node(MeshInstance3D, { mesh: box, material: { color: '#c0a060' } }) ]),
  // lane z=4: rigid pusher moved in physicsProcess, a free crate in its way
  node(PusherPhys, { name: 'PusherPhys', position: [-6, 0.5, 4], gravityScale: 0 }, [ node(CollisionShape3D, { shape: 'box', size: [1, 1, 1] }), node(MeshInstance3D, { mesh: box, material: { color: '#4a7bd0' } }) ]),
  node(RigidBody3D, { name: 'CrateB', position: [0, 0.5, 4] }, [ node(CollisionShape3D, { shape: 'box', size: [1, 1, 1] }), node(MeshInstance3D, { mesh: box, material: { color: '#c0a060' } }) ]),
  // lane z=0: character moved by position += in process, through a wall, into a sensor
  node(Walker, { name: 'Walker', position: [-6, 0.6, 0] }, [ node(CollisionShape3D, { shape: 'capsule', radius: 0.3, height: 1.2 }), node(MeshInstance3D, { mesh: { shape: 'capsule', radius: 0.3, height: 1.2 }, material: { color: '#fff' } }) ]),
  node(StaticBody3D, { name: 'Wall', position: [-2, 1, 0] }, [ node(CollisionShape3D, { shape: 'box', size: [0.3, 2, 2] }), node(MeshInstance3D, { mesh: { shape: 'box', size: [0.3, 2, 2] }, material: { color: '#555' } }) ]),
  node(Sensor, { name: 'SensorWalker', position: [2, 1, 0] }, [ node(CollisionShape3D, { shape: 'box', size: [1, 2, 2] }) ]),
  node(Sensor, { name: 'SensorProc', position: [4, 0.5, -4] }, [ node(CollisionShape3D, { shape: 'box', size: [0.5, 1, 1] }) ]),
]);
