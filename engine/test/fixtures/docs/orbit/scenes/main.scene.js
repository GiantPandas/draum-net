import { node, Node3D } from 'draum';
import { View } from '../scripts/view.js';

export default node(Node3D, { name: 'Main' }, [node(View, { name: 'View' })]);
