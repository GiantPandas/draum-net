import { node, Node3D, Camera3D } from 'draum';
import { Bell, Bullet, Ear, Mover, Tally } from '../scripts/nodes.js';

export default node(Node3D, { name: 'Nodes' }, [
  node(Camera3D, { name: 'Cam', position: [0, 2, 6] }),
  node(Bullet, { name: 'Bullet' }),
  node(Node3D, { name: 'A' }, [node(Mover, { name: 'Mover' })]),
  node(Node3D, { name: 'B' }),
  node(Bell, { name: 'Bell' }),
  node(Ear, { name: 'Ear' }),
  node(Tally, { name: 'Tally' }),
]);
