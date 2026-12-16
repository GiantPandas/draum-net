import { node, Node3D } from 'draum';
import { AddsCamera3D } from '../scripts/cams.js';

// a raw camera, and a Camera3D a script adds at 0.5 s
export default node(Node3D, { name: 'Main' }, [node(AddsCamera3D, { name: 'L' })]);
