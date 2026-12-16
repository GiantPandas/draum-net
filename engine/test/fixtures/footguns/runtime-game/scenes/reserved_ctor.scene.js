import { node, Node3D } from 'draum';
import { Shard } from '../scripts/reserved.js';

export default node(Node3D, { name: 'Main' }, [node(Shard, { name: 'Shard' })]);
