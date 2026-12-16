import { node, Node3D, MeshInstance3D } from 'draum';

export default node(Node3D, { name: 'Bad' }, [
  node(MeshInstance3D, { name: 'Mesh', bogus: 1 }),
]);
