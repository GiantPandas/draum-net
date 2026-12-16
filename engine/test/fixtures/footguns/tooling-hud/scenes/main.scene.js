import { node, Node3D, Camera3D } from 'draum';
import { Probe } from '../scripts/probe.js';

export default node(Node3D, { name: 'World' }, [
  node(Camera3D, { name: 'Cam', position: [0, 1, 6] }),
  node(Probe, { name: 'Probe' }),
]);
