import { node, Node3D } from 'draum';
import { Faker, Mover } from '../scripts/probe.js';

export default node(Node3D, { name: 'Synthetic' }, [node(Faker, { name: 'Faker' }), node(Mover, { name: 'Mover' })]);
