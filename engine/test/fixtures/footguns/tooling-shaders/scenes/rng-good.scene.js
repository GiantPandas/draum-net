import { node, Node3D, Camera3D } from 'draum';
import { Rng } from '../scripts/rng.js';

// A node first uses a shader that builds at tick 30, in game code: its off-screen draw leaves the game's random numbers as they are.
export default node(Node3D, { name: 'World' }, [node(Rng, { name: 'Rng', spawn: 'good' }), node(Camera3D, { name: 'Cam', position: [0, 1, 5] })]);
