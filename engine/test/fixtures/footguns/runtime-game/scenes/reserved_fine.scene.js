import { node, Node3D, MeshInstance3D, CollisionShape3D, StaticBody3D } from 'draum';
import { Ball, Eye, Fine, Sun } from '../scripts/reserved.js';

// Builtin props as class fields and as props, and fields of a script's own: no errors.
export default node(Node3D, { name: 'Main' }, [
  node(Fine, { position: [0, 1, 0], groups: ['shiny'], coinId: 4 }),
  node(MeshInstance3D, { name: 'Plain', position: [2, 1, 0], visible: true, groups: ['plain'], processMode: 'always', mesh: { shape: 'sphere' }, shadows: false }),
  node(StaticBody3D, { name: 'Ground', position: [0, -0.5, 0] }, [node(CollisionShape3D, { shape: 'box', size: [20, 1, 20] })]),
  node(Ball, { name: 'Ball', position: [0, 3, 0] }, [node(CollisionShape3D, { shape: 'sphere', radius: 0.5 })]),
  node(Sun, { name: 'Sun' }),
  node(Eye, { name: 'Eye', position: [0, 2, 6] }),
]);
