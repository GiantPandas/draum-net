import { node, Node3D } from 'draum';
import { Gem } from '../scripts/reserved.js';

export default node(Node3D, { name: 'Main' }, [node(Gem, { name: 'Gem' })]);
