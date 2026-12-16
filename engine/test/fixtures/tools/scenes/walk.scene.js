import { node, Node3D, CollisionShape3D } from 'draum';
import { Leaver } from '../scripts/leaver.js';

// no lights: the first frame drawn makes the default ones
export default node(Node3D, { name: 'Walk' }, [
  node(Leaver, { name: 'Leaver', position: [0, 1, 0] }, [node(CollisionShape3D, { shape: 'capsule', radius: 0.4, height: 1.6 })]),
]);
