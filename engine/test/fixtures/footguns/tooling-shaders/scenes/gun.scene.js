import { node, Node3D, Camera3D } from 'draum';
import { Gun } from '../scripts/gun.js';

export default node(Node3D, { name: 'Range' }, [node(Gun, { name: 'Gun' }), node(Camera3D, { name: 'Cam', position: [0, 1, 5] })]);
