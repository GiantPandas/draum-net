import { node, MeshInstance3D } from 'draum';
import { Portal } from '../scripts/portal.js';

export default node(Portal, { name: 'Portal' }, [
  node(MeshInstance3D, { name: 'Ring', position: [0, 0.04, 0], mesh: { shape: 'torus', radius: 0.7, tube: 0.07, segments: 32 }, material: { color: '#ff4d6d', emissive: '#ff4d6d', emissiveIntensity: 2 }, shadows: false }),
]);
