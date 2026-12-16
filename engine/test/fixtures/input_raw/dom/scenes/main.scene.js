import { node, Node3D, Camera3D } from 'draum';
import { Dom } from '../scripts/dom.js';

export default node(Node3D, { name: 'World' }, [node(Camera3D, { name: 'Cam', position: [0, 1, 6] }), node(Dom, { name: 'Dom' })]);
