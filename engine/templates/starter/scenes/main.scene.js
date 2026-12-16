import { node, Node3D, StaticBody3D, CollisionShape3D, MeshInstance3D, DirectionalLight3D, WorldEnvironment } from 'draum';
import { Player } from '../scripts/player.js';
import { FollowCamera } from '../scripts/follow_camera.js';
import coin from './coin.scene.js';

export default node(Node3D, { name: 'Main' }, [
  node(WorldEnvironment, { background: ['#8ec5f0', '#e8f2fa'], ambientEnergy: 0.6 }),
  node(DirectionalLight3D, { energy: 2.6 }),

  node(StaticBody3D, { name: 'Ground', position: [0, -0.5, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [20, 1, 20] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [20, 1, 20] }, material: { color: '#6f9e5a', roughness: 0.9 } }),
  ]),
  node(StaticBody3D, { name: 'Step', position: [4, 0.5, -3] }, [
    node(CollisionShape3D, { shape: 'box', size: [3, 1, 3] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [3, 1, 3] }, material: { color: '#9a9184', roughness: 0.8 } }),
  ]),

  node(Player, { name: 'Player', position: [0, 1, 0] }, [
    node(CollisionShape3D, { shape: 'capsule', radius: 0.4, height: 1.6 }),
    node(MeshInstance3D, { mesh: { shape: 'capsule', radius: 0.4, height: 1.6 }, material: { color: '#4a7bd0', roughness: 0.5 } }),
  ]),

  node(coin, { name: 'Coin1', position: [3, 1, 0] }),
  node(coin, { name: 'Coin2', position: [-3, 1, -2] }),
  node(coin, { name: 'Coin3', position: [4, 2, -3] }),

  node(FollowCamera, { name: 'Camera' }),
]);
