import { node, MeshInstance3D } from 'draum';
import { Bullet } from '../scripts/bullet.js';

// the capsule lies along +Z, and the bullet turns its +Z along its velocity
export default node(Bullet, { name: 'Bullet', groups: ['bullet'] }, [
  node(MeshInstance3D, { rotation: [Math.PI / 2, 0, 0], mesh: { shape: 'capsule', radius: 0.09, height: 0.6, segments: 8 }, material: { color: '#fff3b0', emissive: '#ffcc33', emissiveIntensity: 3 }, shadows: false }),
]);
