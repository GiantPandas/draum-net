import { node, Node3D, Camera3D, AudioStreamPlayer3D, MeshInstance3D } from 'draum';
import { Player } from '../scripts/player.js';
import { Coin } from '../scripts/coin.js';
import { Enemy } from '../scripts/enemy.js';
import { Spinner } from '../scripts/spinner.js';

export default node(Node3D, { name: 'Main' }, [
  node(Player, { name: 'Player', speed: 5 }),
  node(Coin, { name: 'Coin', userData: { gold: true }, value: 2 }),
  node(Enemy, { name: 'Enemy' }),
  node(AudioStreamPlayer3D, { name: 'Music', stream: 'theme' }),
  node(AudioStreamPlayer3D, { name: 'Ding', stream: 'coin' }),
  node(MeshInstance3D, { name: 'Box', mesh: { shape: 'box', size: [1, 1, 1] }, castShadow: true }),
  node(Spinner, { name: 'Spinner' }),
  node(Camera3D, { name: 'Cam', position: [0, 2, 6] }),
]);
