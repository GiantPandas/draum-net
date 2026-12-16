import { node } from 'draum';
import { Counter } from '../scripts/nodes.js';

export default node(Counter, { name: 'Counter', groups: ['counters'] });
