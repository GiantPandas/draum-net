import { node, Node3D } from 'draum';

// userData is three's: as a props key it is an error.
export default node(Node3D, { name: 'Main' }, [
  node(Node3D, { name: 'Holder', position: [0, 1, 0], userData: { hp: 3 } }),
]);
