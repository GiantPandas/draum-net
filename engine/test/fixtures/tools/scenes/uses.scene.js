import { node, Node3D } from 'draum';
import box from './box.scene.js';

// the bad prop is written here, on line 7, not in box.scene.js
export default node(Node3D, { name: 'Uses' }, [
  node(box, { name: 'B1' }),
  node(box, { name: 'B2', wrongProp: 3 }),
]);
