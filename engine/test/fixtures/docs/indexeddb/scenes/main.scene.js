import { node, Node3D, Camera3D } from 'draum';
import { Saver } from '../scripts/saver.js';

export default node(Node3D, { name: 'Main' }, [node(Camera3D, { name: 'Cam' }), node(Saver, { name: 'Saver' })]);
