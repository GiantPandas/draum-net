import { node, Node3D, Camera3D } from 'draum';
import { Raw } from '../scripts/cams.js';

// a raw camera first in tree order, then a Camera3D
export default node(Node3D, { name: 'Main' }, [node(Raw, { name: 'Raw' }), node(Camera3D, { name: 'Cam', position: [0, 3, 9] })]);
