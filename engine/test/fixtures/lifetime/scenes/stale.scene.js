import { node, Node3D, Camera3D } from 'draum';
import { Stale } from '../scripts/death.js';

export default node(Node3D, { name: 'Stale' }, [
  node(Camera3D, { name: 'Cam', position: [0, 2, 6] }),
  node(Stale, { name: 'Player' }),
]);
