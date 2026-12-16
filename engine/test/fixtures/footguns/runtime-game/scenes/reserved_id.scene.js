import { node, Node3D } from 'draum';
import { Coin } from '../scripts/reserved.js';

export default node(Node3D, { name: 'Main' }, [node(Coin, { name: 'Coin' })]);
