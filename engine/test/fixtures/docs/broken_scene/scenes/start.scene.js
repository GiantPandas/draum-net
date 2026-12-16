import { node, Node3D, Camera3D } from 'draum';
import { Go } from '../scripts/go.js';

export default node(Node3D, { name: 'Main' }, [node(Camera3D, { name: 'Cam' }), node(Go, { name: 'Go' })]);
