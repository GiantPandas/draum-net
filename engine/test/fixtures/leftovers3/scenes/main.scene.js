import { Camera3D, node, Node3D } from 'draum';
import { Counter } from '../scripts/counter.js';

export default node(Node3D, { name: 'Main' }, [node(Camera3D, { name: 'Camera', position: [0, 2, 6] }), node(Counter, { name: 'Counter' })]);
