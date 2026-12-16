import { node, Node3D, MeshInstance3D, MultiMesh3D, StaticBody3D, CollisionShape3D, DirectionalLight3D, OmniLight3D, WorldEnvironment, Camera3D } from 'draum';
import { Spinner } from '../scripts/looks.js';

// Every mesh shape and the material settings, written as data.
export default node(Node3D, { name: 'Shapes' }, [
  node(WorldEnvironment, { name: 'Env', background: ['#2a3140', '#59657a'], ambientEnergy: 0.5, environment: 'studio' }),
  node(DirectionalLight3D, { name: 'Sun', energy: 2.4, rotation: [-0.9, 0.5, 0] }),
  node(OmniLight3D, { name: 'Lamp', color: '#ffb070', energy: 6, range: 6, position: [0, 2.5, 2] }),

  node(StaticBody3D, { name: 'Floor' }, [
    node(MeshInstance3D, { name: 'FloorMesh', mesh: { shape: 'plane', size: [16, 8] }, material: { map: 'textures/checker.png', roughness: 0.9 } }),
    node(CollisionShape3D, { shape: 'box', fit: 'FloorMesh' }),
  ]),
  node(MeshInstance3D, { name: 'Box', mesh: { shape: 'box', size: [1, 1, 1] }, material: { color: '#d9534f', roughness: 0.6 }, position: [-6, 0.5, 0] }),
  node(MeshInstance3D, { name: 'Sphere', mesh: { shape: 'sphere', radius: 0.5 }, material: { color: '#c0c4cc', metalness: 1, roughness: 0.2 }, position: [-4, 0.5, 0] }),
  node(MeshInstance3D, { name: 'Cylinder', mesh: { shape: 'cylinder', radius: 0.4, height: 1.2, segments: 8 }, material: { color: '#5cb85c', flatShading: true }, position: [-2, 0.6, 0] }),
  node(MeshInstance3D, { name: 'Capsule', mesh: { shape: 'capsule', radius: 0.35, height: 1.4 }, material: { color: '#4a7bd0' }, position: [0, 0.7, 0] }),
  node(MeshInstance3D, { name: 'Cone', mesh: { shape: 'cone', radius: 0.5, height: 1 }, material: { color: '#f0ad4e', emissive: '#f0ad4e', emissiveIntensity: 0.6 }, position: [2, 0.5, 0] }),
  node(MeshInstance3D, { name: 'Torus', mesh: { shape: 'torus', radius: 0.45, tube: 0.15 }, material: { color: '#9b59b6', metalness: 0.5, roughness: 0.3 }, position: [4, 0.15, 0] }),
  node(MeshInstance3D, { name: 'Glass', mesh: { shape: 'box', size: [1, 1.4, 0.2] }, material: { color: '#88ccff', opacity: 0.45 }, position: [6, 0.7, 0] }),
  node(MeshInstance3D, { name: 'Twin1', mesh: { shape: 'sphere', radius: 0.3 }, material: { color: '#e8e8e8' }, position: [-1, 0.3, 2] }),
  node(MeshInstance3D, { name: 'Twin2', mesh: { radius: 0.3, shape: 'sphere' }, material: { color: '#E8E8E8' }, position: [1, 0.3, 2] }),
  node(Spinner, { name: 'Spinner', position: [0, 2.2, 0] }),
  node(MultiMesh3D, { name: 'Walkers', src: 'assets/stick.asset.js', count: 4, position: [-1.5, 0, -2.5] }),

  node(Camera3D, { name: 'Cam', position: [0, 4.5, 9], rotation: [-0.42, 0, 0] }),
]);
