import { node, Camera3D } from 'draum';
import { Pauser, Watch } from '../scripts/pause.js';

export default node(Pauser, { name: 'Pauser' }, [node(Camera3D, { name: 'Cam', position: [0, 2, 6] }), node(Watch, { name: 'Watch' })]);
