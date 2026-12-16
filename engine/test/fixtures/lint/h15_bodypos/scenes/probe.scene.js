import { node, Node3D, StaticBody3D, CollisionShape3D, MeshInstance3D, DirectionalLight3D, WorldEnvironment, Camera3D, Area3D } from 'draum';
import { LiftPhys, LiftProc, Rider, Pusher, Walker } from '../scripts/probe.js';
const liftMesh = { shape: 'box', size: [2, 0.5, 2] };
export default node(Node3D, { name: 'World' }, [
  node(WorldEnvironment, { background: ['#8ec5f0', '#e8f2fa'], ambientEnergy: 0.6 }),
  node(DirectionalLight3D, { energy: 2.6, rotation: [-0.9, 0.4, 0] }),
  node(Camera3D, { name: 'Cam', position: [0, 5, 12], rotation: [-0.3, 0, 0] }),
  node(StaticBody3D, { name: 'Ground', position: [0, -0.5, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [30, 1, 30] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [30, 1, 30] }, material: { color: '#6f9e5a' } }),
  ]),
  node(LiftPhys, { name: 'LiftPhys', position: [-3, 0.25, -3] }, [
    node(CollisionShape3D, { shape: 'box', size: [2, 0.5, 2] }),
    node(MeshInstance3D, { mesh: liftMesh, material: { color: '#4a7bd0' } }),
  ]),
  node(LiftProc, { name: 'LiftProc', position: [3, 0.25, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [2, 0.5, 2] }),
    node(MeshInstance3D, { mesh: liftMesh, material: { color: '#d04a4a' } }),
  ]),
  node(Rider, { name: 'RiderPhys', position: [-3, 1.3, -3] }, [
    node(CollisionShape3D, { shape: 'capsule', radius: 0.3, height: 1.2 }),
    node(MeshInstance3D, { mesh: { shape: 'capsule', radius: 0.3, height: 1.2 }, material: { color: '#fff' } }),
  ]),
  node(Rider, { name: 'RiderProc', position: [3, 1.3, 0] }, [
    node(CollisionShape3D, { shape: 'capsule', radius: 0.3, height: 1.2 }),
    node(MeshInstance3D, { mesh: { shape: 'capsule', radius: 0.3, height: 1.2 }, material: { color: '#fff' } }),
  ]),
]);
