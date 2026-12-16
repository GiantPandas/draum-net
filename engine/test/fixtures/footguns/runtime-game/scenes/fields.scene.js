import { node, Node3D } from 'draum';
import { ArrowHooks, FieldCheck, Grouped, Placed, PlacedXYZ, Turned } from '../scripts/fields.js';

// Hooks as arrow-function fields, and position, rotation, scale and groups as class fields (props win over them).
export default node(Node3D, { name: 'Main' }, [
  node(ArrowHooks, { name: 'Hooks' }),
  node(Grouped, { name: 'G' }),
  node(Placed, { name: 'P' }),
  node(Placed, { name: 'P2', position: [1, 1, 1], groups: ['extra'] }),
  node(PlacedXYZ, { name: 'PX' }),
  // { x, y, z } as props
  node(Node3D, { name: 'PO', position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 1, z: 0 }, scale: { x: 2, y: 2, z: 2 } }),
  node(Turned, { name: 'T' }),
  node(FieldCheck, { name: 'Check' }),
]);
