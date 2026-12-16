import { node, Node3D } from 'draum';
import { Raw } from '../scripts/cams.js';

// raw cameras only
export default node(Node3D, { name: 'Main' }, [node(Raw, { name: 'B', at: [7, 7, 7] }), node(Raw, { name: 'A' })]);
