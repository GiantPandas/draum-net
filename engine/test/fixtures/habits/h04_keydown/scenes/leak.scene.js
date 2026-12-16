import { node, Node3D } from 'draum';
import { Leak } from '../scripts/leak.js';
export default node(Node3D, { name: 'W' }, [ node(Leak, { name: 'Leak' }) ]);
