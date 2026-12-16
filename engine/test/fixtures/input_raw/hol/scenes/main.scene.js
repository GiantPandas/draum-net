import { node, Node3D, Camera3D } from 'draum';
import { Hol } from '../scripts/h.js';
export default node(Node3D, { name: 'World' }, [node(Camera3D, { name: 'Cam', position: [0, 2, 6] }), node(Hol, { name: 'Hol' })]);
