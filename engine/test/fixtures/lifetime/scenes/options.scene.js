import { node, Node3D } from 'draum';
import { Options } from '../scripts/options.js';

export default node(Node3D, { name: 'Opts' }, [node(Options, { name: 'Options' })]);
