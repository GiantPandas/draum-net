import { node, Node3D, Camera3D } from 'draum';
import { Starter } from '../scripts/starter.js';

// Changes to the arena scene, given as an imported scene object, at 0.2 s.
export default node(Node3D, { name: 'Menu' }, [node(Starter, { name: 'Starter' }), node(Camera3D, { position: [0, 2, 6] })]);
