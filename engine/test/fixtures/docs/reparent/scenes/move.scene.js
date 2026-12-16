import { node, Node3D, Camera3D } from 'draum';
import { Mover, Boss } from '../scripts/movers.js';

// the Mover moves from A to B at 0.5 s, in one tick
export default node(Node3D, { name: 'Main' }, [
  node(Camera3D, { name: 'Cam', position: [0, 2, 8] }),
  node(Node3D, { name: 'A' }, [node(Mover, { name: 'Mover' })]),
  node(Node3D, { name: 'B' }),
  node(Boss, { name: 'Boss', later: false }),
]);
