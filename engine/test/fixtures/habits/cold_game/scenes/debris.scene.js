import { node, CollisionShape3D, MeshInstance3D } from 'draum';
import { Debris } from '../scripts/debris.js';

// layer 16 = debris: it lands on the world (1) and touches nothing else
export default node(Debris, { name: 'Debris', layer: 16, mask: 1, mass: 0.2 }, [
  node(CollisionShape3D, { shape: 'box', size: [0.22, 0.22, 0.22] }),
  node(MeshInstance3D, { name: 'Mesh', mesh: { shape: 'box', size: [0.22, 0.22, 0.22] }, material: { color: '#e0484f', roughness: 0.6 }, shadows: false }),
]);
