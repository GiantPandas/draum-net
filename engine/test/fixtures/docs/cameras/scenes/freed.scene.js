import { node, Node3D, Camera3D } from 'draum';
import { Raw, Freer } from '../scripts/cams.js';

// the drawn Camera3D (CamB) is freed at 0.5 s; the raw camera is first in tree order
export default node(Node3D, { name: 'Main' }, [
  node(Raw, { name: 'Raw' }),
  node(Camera3D, { name: 'CamA', position: [0, 3, 9] }),
  node(Camera3D, { name: 'CamB', current: true, position: [0, 5, 9] }),
  node(Freer, { name: 'Freer', target: 'CamB' }),
]);
