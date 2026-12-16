import { Camera3D, node, Node3D } from 'draum';
import { Adder, Spawner } from '../scripts/spawner.js';

export default node(Node3D, { name: 'Main' }, [
  node(Camera3D, { name: 'Camera', position: [0, 2, 6] }),
  node(Spawner, { name: 'Spawner' }),
  node(Adder, { name: 'Adder' }),
]);
