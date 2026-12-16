import { node, Node3D, Camera3D } from 'draum';
import { Dier } from '../scripts/dier.js';

export default node(Node3D, { name: 'Arena' }, [node(Dier, { name: 'Player' }), node(Camera3D, { position: [0, 2, 6] })]);
