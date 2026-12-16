import { node, Node3D } from 'draum';
import { Keeper } from '../scripts/reserved.js';

export default node(Node3D, { name: 'Main' }, [node(Keeper, { name: 'Keeper' })]);
