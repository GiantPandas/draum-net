import { node, Node3D } from 'draum';
import { RemovesCamera } from '../scripts/cams.js';

// a raw camera chosen with tree.camera, then taken off its node with this.remove: it stops being tree.camera
export default node(Node3D, { name: 'Main' }, [node(RemovesCamera, { name: 'R' })]);
