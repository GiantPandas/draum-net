import { node, RigidBody3D, CollisionShape3D, MeshInstance3D } from 'draum';

// layer 8 = crates
export default node(RigidBody3D, { name: 'Crate', groups: ['crate'], layer: 8, mass: 2, linearDamp: 1.2, angularDamp: 1.5 }, [
  node(CollisionShape3D, { shape: 'box', size: [1, 1, 1] }),
  node(MeshInstance3D, { mesh: { shape: 'box', size: [1, 1, 1] }, material: { color: '#b07a3f', roughness: 0.85 } }, [
    node(MeshInstance3D, { name: 'BandTop', position: [0, 0.38, 0], mesh: { shape: 'box', size: [1.02, 0.12, 1.02] }, material: { color: '#6b4524', roughness: 0.9 } }),
    node(MeshInstance3D, { name: 'BandBottom', position: [0, -0.38, 0], mesh: { shape: 'box', size: [1.02, 0.12, 1.02] }, material: { color: '#6b4524', roughness: 0.9 } }),
  ]),
]);
