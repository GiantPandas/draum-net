import { node, Camera3D } from 'draum';
import { Wired } from '../scripts/ctor.js';

export default node(Wired, { name: 'Wired' }, [node(Camera3D, { name: 'Cam', position: [0, 2, 6] })]);
