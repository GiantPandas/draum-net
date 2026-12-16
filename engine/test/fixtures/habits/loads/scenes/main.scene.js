import { node, Node3D, Camera3D } from 'draum';
import { AsyncReady, Cached, MidFetch } from '../scripts/probes.js';

export default node(Node3D, { name: 'World' }, [
  node(Camera3D, { name: 'Cam', position: [0, 2, 6] }),
  node(MidFetch, { name: 'MidFetch' }),
  node(AsyncReady, { name: 'AsyncReady' }),
  node(Cached, { name: 'Cached' }),
]);
