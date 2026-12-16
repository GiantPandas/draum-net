import { node, Node3D } from 'draum';
import { Arena } from '../scripts/arena.js';

export default node(Node3D, { name: 'Main' }, [
  node(Arena, { name: 'Arena' }),
]);
