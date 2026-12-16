import { node, Node3D } from 'draum';
import { Ball } from '../scripts/reserved.js';

// On a script class a reserved props key would be a field of the script: the error says to rename it.
export default node(Node3D, { name: 'Main' }, [node(Ball, { name: 'Ball', userData: { hp: 3 } })]);
