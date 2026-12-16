import { node, Node3D, Camera3D } from 'draum';
import { Pauser, Sleeper, Tally } from '../scripts/owners.js';

export default node(Node3D, { name: 'B' }, [
  node(Camera3D, { name: 'Cam', position: [0, 2, 6] }),
  node(Pauser, { name: 'Pauser', processMode: 'always' }),
  node(Sleeper, { name: 'Blink', processMode: 'always' }),
  node(Sleeper, { name: 'Nap' }),
  node(Tally, { name: 'Tally' }),
]);
