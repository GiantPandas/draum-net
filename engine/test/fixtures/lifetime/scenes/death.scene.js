import { node, Node3D, Camera3D } from 'draum';
import { Hero } from '../scripts/death.js';

export default node(Node3D, { name: 'Death' }, [
  node(Camera3D, { name: 'Cam', position: [0, 2, 6] }),
  node(Hero, { name: 'Player' }),
]);
