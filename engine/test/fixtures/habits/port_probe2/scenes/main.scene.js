import { node, Node3D, WorldEnvironment } from 'draum';
import { Runner } from '../scripts/runner.js';

export default node(Node3D, { name: 'Main' }, [
  node(WorldEnvironment, { background: '#87ceeb', fog: { color: '#87ceeb', near: 30, far: 90 } }),
  node(Runner, { name: 'Runner' }),
]);
