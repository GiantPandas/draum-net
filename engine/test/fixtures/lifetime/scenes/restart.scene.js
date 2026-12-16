import { node, Camera3D } from 'draum';
import { Fallen, Restart } from '../scripts/restart.js';

export default node(Restart, { name: 'Restart' }, [node(Camera3D, { name: 'Cam', position: [0, 2, 6] }), node(Fallen, { name: 'Player' })]);
