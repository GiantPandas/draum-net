import { node, Camera3D } from 'draum';
import { Run } from '../scripts/state_run.js';

export default node(Run, { name: 'Run' }, [node(Camera3D, { name: 'Cam', position: [0, 2, 6] })]);
