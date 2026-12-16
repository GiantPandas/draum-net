import { node, Node3D } from 'draum';
import box from './box.scene.js';

export default node(Node3D, { name: 'Places' }, [
  node(box, { name: 'B1', position: [1, 0, 0] }),
]);
