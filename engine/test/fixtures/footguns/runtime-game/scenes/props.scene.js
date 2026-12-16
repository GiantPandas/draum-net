import { node, Node3D, Camera3D } from 'draum';
import walker from './walker.scene.js';
import { Kit, RED, Restarter, SHARED } from '../scripts/props.js';
import { Spawner } from '../scripts/spawner.js';

// Two instances of a scene whose props hold an array and an object, a node given objects that must stay shared, a
// third instance a script makes with an object of its own, and a reload at 0.5 s.
export default node(Node3D, { name: 'Main' }, [
  node(walker, { name: 'W1' }),
  node(walker, { name: 'W2', position: [2, 0, 0] }),
  node(Kit, { name: 'Kit', geometry: SHARED.geometry, table: SHARED.table, helper: SHARED.helper, pick: SHARED.pick, nested: SHARED.nested, team: RED }),
  node(Spawner, { name: 'Spawner' }),
  node(Restarter, { name: 'Restarter' }),
  node(Camera3D, { position: [0, 2, 8] }),
]);
