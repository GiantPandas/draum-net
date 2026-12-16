import { node, Camera3D } from 'draum';
import { Claims } from '../scripts/claims.js';

export default node(Claims, { name: 'Claims' }, [node(Camera3D, { name: 'Cam', position: [0, 2, 6] })]);
