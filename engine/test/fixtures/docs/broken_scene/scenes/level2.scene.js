import { node, Node3D } from 'draum';
import { Broken } from '../scripts/broken.js';

export default node(Node3D, { name: 'Level2' }, [node(Broken, { name: 'Broken' })]);
