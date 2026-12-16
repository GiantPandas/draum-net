import { node, Node3D, MeshInstance3D, DirectionalLight3D } from 'draum';
import { AspectProbe } from '../scripts/cameras.js';

// A raw camera with aspect 1, which a script projects through each tick.
export default node(Node3D, { name: 'Main' }, [
  node(MeshInstance3D, { name: 'Cube', position: [3, 0, 0], mesh: { shape: 'box', size: [1, 1, 1] } }),
  node(DirectionalLight3D, { name: 'Sun' }),
  node(AspectProbe, { name: 'Probe' }),
]);
