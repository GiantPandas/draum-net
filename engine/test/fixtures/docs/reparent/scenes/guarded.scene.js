import { node, Node3D, Camera3D } from 'draum';
import { Mover, Boss } from '../scripts/movers.js';

// taken out and added back later, with the Mover's mesh made once
export default node(Node3D, { name: 'Main' }, [
  node(Camera3D, { name: 'Cam', position: [0, 2, 8] }),
  node(Node3D, { name: 'A' }, [node(Mover, { name: 'Mover', guard: true })]),
  node(Node3D, { name: 'B' }),
  node(Boss, { name: 'Boss', later: true }),
]);
