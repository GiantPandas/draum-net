import { node, Camera3D } from 'draum';
import { Probe } from '../scripts/probe.js';

export default node(Probe, { name: 'Probe' }, [node(Camera3D, { name: 'Camera', position: [0, 2, 6] })]);
