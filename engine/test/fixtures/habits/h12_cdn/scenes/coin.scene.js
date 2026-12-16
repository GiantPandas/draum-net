import { node, CollisionShape3D, MeshInstance3D } from 'draum';
import { Coin } from '../scripts/coin.js';

export default node(Coin, { groups: ['coin'] }, [
  node(CollisionShape3D, { shape: 'sphere', radius: 0.5 }),
  node(MeshInstance3D, { mesh: { shape: 'cylinder', radius: 0.4, height: 0.08, segments: 24 }, material: { color: '#f2c14e', metalness: 0.6, roughness: 0.3 }, rotation: [Math.PI / 2, 0, 0] }),
]);
