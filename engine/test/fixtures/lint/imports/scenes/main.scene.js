import { node, Node3D } from 'draum';
import { Coin } from '../scripts/coin.js';
import { Board } from '../scripts/good.js';

export default node(Node3D, { name: 'Main' }, [node(Board, { name: 'Board' }), node(Coin, { name: 'Coin' })]);
