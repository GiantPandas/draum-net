import { node, Node3D, Camera3D } from 'draum';
import { Bomb, Director, Spinner } from '../scripts/owners.js';

export default node(Node3D, { name: 'A' }, [
  node(Camera3D, { name: 'Cam', position: [0, 2, 6] }),
  node(Director, { name: 'Director' }),
  node(Spinner, { name: 'Spinner' }),
  node(Bomb, { name: 'Bomb' }),
]);
