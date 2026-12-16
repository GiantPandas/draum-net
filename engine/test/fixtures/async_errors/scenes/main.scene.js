import { node, Node3D } from 'draum';
import { Asy } from '../scripts/asy.js';

export default node(Node3D, { name: 'Main' }, [node(Asy, { name: 'Asy' })]);
