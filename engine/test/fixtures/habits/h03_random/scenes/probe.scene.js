import { node, Node3D, StaticBody3D, CollisionShape3D, MeshInstance3D, DirectionalLight3D, WorldEnvironment, Camera3D } from 'draum';
import { Probe } from '../scripts/probe.js';

// Habit: scatter obstacles with Math.random() while building the scene (module scope)
const rocks = [];
for (let i = 0; i < 5; i++) {
  rocks.push(node(MeshInstance3D, { name: 'Rock' + i, position: [Math.random() * 16 - 8, 0.3, Math.random() * 16 - 8],
    mesh: { shape: 'sphere', radius: 0.3 }, material: { color: '#888' } }));
}

export default node(Node3D, { name: 'World' }, [
  node(WorldEnvironment, { background: ['#8ec5f0', '#e8f2fa'], ambientEnergy: 0.6 }),
  node(DirectionalLight3D, { energy: 2.6, rotation: [-0.9, 0.4, 0] }),
  node(Camera3D, { name: 'Cam', position: [0, 6, 10], rotation: [-0.54, 0, 0] }),
  node(StaticBody3D, { name: 'Ground', position: [0, -0.5, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [20, 1, 20] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [20, 1, 20] }, material: { color: '#6f9e5a', roughness: 0.9 } }),
  ]),
  ...rocks,
  node(Probe, { name: 'Probe', position: [0, 1, 0] }, [
    node(MeshInstance3D, { name: 'Body', mesh: { shape: 'box', size: [1, 1, 1] }, material: { color: '#d04a4a' } }),
  ]),
]);
