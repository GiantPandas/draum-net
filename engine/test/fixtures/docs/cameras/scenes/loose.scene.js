import { node, Node3D } from 'draum';
import { Loose } from '../scripts/cams.js';

// a raw camera chosen with tree.camera and never added to the scene: it stays tree.camera
export default node(Node3D, { name: 'Main' }, [node(Loose, { name: 'L' })]);
