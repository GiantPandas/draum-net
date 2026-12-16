import { node, Node3D, Camera3D } from 'draum';
import { Relay, Spawner, Watcher } from '../scripts/spawn.js';

export default node(Node3D, { name: 'Spawn' }, [
  node(Camera3D, { name: 'Cam', position: [0, 2, 6] }),
  node(Spawner, { name: 'Spawner' }),
  node(Relay, { name: 'Relay' }, [node(Node3D, { name: 'Bell' }), node(Watcher, { name: 'Stay' }), node(Watcher, { name: 'Gone' })]),
]);
