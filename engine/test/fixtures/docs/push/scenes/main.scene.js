import { node, Node3D, StaticBody3D, RigidBody3D, CollisionShape3D, MeshInstance3D, DirectionalLight3D, Camera3D } from 'draum';
import { Pusher } from '../scripts/pusher.js';

export default node(Node3D, { name: 'Main' }, [
  node(DirectionalLight3D, { rotation: [-1, 0.4, 0] }),
  node(Camera3D, { position: [2, 4, 9], rotation: [-0.35, 0, 0] }),
  node(StaticBody3D, { name: 'Ground', position: [0, -0.5, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [20, 1, 6] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [20, 1, 6] }, material: { color: '#6f9e5a' } }),
  ]),
  node(Pusher, { name: 'Player', position: [0, 0.9, 0] }, [
    node(CollisionShape3D, { shape: 'capsule', radius: 0.4, height: 1.8 }),
    node(MeshInstance3D, { mesh: { shape: 'capsule', radius: 0.4, height: 1.8 }, material: { color: '#4a7bd0' } }),
  ]),
  node(RigidBody3D, { name: 'Crate', position: [2.5, 0.5, 0], mass: 2 }, [
    node(CollisionShape3D, { shape: 'box', size: [1, 1, 1] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [1, 1, 1] }, material: { color: '#a0703c' } }),
  ]),
]);
