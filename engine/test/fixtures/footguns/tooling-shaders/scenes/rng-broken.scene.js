import { node, Node3D, Camera3D } from 'draum';
import { Rng } from '../scripts/rng.js';

// rng-good with a shader that cannot build: nothing is drawn off screen.
export default node(Node3D, { name: 'World' }, [node(Rng, { name: 'Rng', spawn: 'bad' }), node(Camera3D, { name: 'Cam', position: [0, 1, 5] })]);
