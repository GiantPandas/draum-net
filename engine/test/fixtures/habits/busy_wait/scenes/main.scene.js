import { node, Node3D, Camera3D } from 'draum';
import { Counter, Waiter } from '../scripts/probe.js';

export default node(Node3D, { name: 'World' }, [
  node(Camera3D, { name: 'Cam', position: [0, 2, 6] }),
  node(Waiter, { name: 'Waiter' }),
  node(Counter, { name: 'Counter' }),
]);
