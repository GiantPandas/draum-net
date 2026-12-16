import { node } from 'draum';
import { Walker } from '../scripts/props.js';

export default node(Walker, { waypoints: [[0, 0, 0], [1, 0, 0]], route: { name: 'loop', stops: [[0, 0, 0]] } });
