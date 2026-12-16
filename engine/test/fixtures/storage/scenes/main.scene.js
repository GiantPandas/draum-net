import { node, Node3D, Camera3D } from 'draum';
import { Probe } from '../scripts/probe.js';

export default node(Node3D, { name: 'Main' }, [
  node(Camera3D, { name: 'Camera', position: [0, 2, 6] }),
  node(Probe, { name: 'Probe' }),
]);
