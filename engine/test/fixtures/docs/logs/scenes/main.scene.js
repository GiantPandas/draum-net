import { node, Node3D, Camera3D } from 'draum';
import { Logs } from '../scripts/logs.js';

export default node(Node3D, { name: 'Main' }, [node(Camera3D, { name: 'Cam' }), node(Logs, { name: 'Logs' })]);
