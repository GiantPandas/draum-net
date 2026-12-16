import { node, Asset, CollisionShape3D } from 'draum';
import { Coin } from '../scripts/coin.js';

// The coin asset stands on y = 0 and is 0.6 m across: lower it so the node's origin is the coin's centre.
export default node(Coin, { groups: ['coin'], mask: 2 }, [
  node(CollisionShape3D, { shape: 'sphere', radius: 0.55 }),
  node(Asset, { name: 'Model', src: 'assets/coin.asset.js', position: [0, -0.3, 0], materials: { gold: { shader: 'shaders/coin-shine.shader.js' } } }),
]);
