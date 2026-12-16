import { node, Node3D, Camera3D } from 'draum';
import { Shooter, Walker } from '../scripts/hooks.js';

export default node(Node3D, { name: 'World' }, [
  node(Camera3D, { name: 'Cam', position: [0, 2, 6] }),
  node(Walker, { name: 'Walker' }),
  node(Walker, { name: 'Walker2' }),
  node(Shooter, { name: 'Shooter' }),
]);
