import { node, CollisionShape3D, MeshInstance3D } from 'draum';
import { Enemy } from '../scripts/enemy.js';

// layer 4 = enemies; they collide with the world (1), the player (2), each other (4) and crates (8)
export default node(Enemy, { name: 'Enemy', groups: ['enemy'], layer: 4, mask: 1 | 2 | 4 | 8 }, [
  node(CollisionShape3D, { shape: 'capsule', radius: 0.45, height: 1.3 }),
  node(MeshInstance3D, { name: 'Body', mesh: { shape: 'capsule', radius: 0.45, height: 1.3 }, material: { color: '#e0484f', roughness: 0.5 } }, [
    node(MeshInstance3D, { name: 'EyeL', position: [-0.17, 0.25, 0.38], mesh: { shape: 'sphere', radius: 0.1 }, material: { color: '#fff6c8', emissive: '#fff6c8', emissiveIntensity: 1.5 } }),
    node(MeshInstance3D, { name: 'EyeR', position: [0.17, 0.25, 0.38], mesh: { shape: 'sphere', radius: 0.1 }, material: { color: '#fff6c8', emissive: '#fff6c8', emissiveIntensity: 1.5 } }),
    node(MeshInstance3D, { name: 'HornL', position: [-0.22, 0.72, 0], rotation: [0, 0, 0.4], mesh: { shape: 'cone', radius: 0.1, height: 0.35 }, material: { color: '#2a1a1f' } }),
    node(MeshInstance3D, { name: 'HornR', position: [0.22, 0.72, 0], rotation: [0, 0, -0.4], mesh: { shape: 'cone', radius: 0.1, height: 0.35 }, material: { color: '#2a1a1f' } }),
  ]),
]);
