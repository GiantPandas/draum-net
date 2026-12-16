import { node, Node3D } from 'draum';
import { Music, Quiet } from '../scripts/music.js';
import { Roller } from '../scripts/roller.js';

export default node(Node3D, { name: 'Band' }, [node(Music, { name: 'Music', stream: 'tehme2' }), node(Quiet, { name: 'Quiet', stream: 'jump' }), node(Roller, { name: 'Roller' })]);
