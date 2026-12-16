import { node, Camera3D } from 'draum';
import { Echo, Level } from '../scripts/level.js';

export default node(Level, { name: 'Level' }, [node(Camera3D, { name: 'Cam', position: [0, 2, 6] }), node(Echo, { name: 'Echo' })]);
