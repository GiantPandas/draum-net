import { Sleeper } from './scripts/owners.js';

// Who owns a timer: the code after an await of one, a node added to the root, a freed node, and a frame that another
// frame cancels. Scene a changes to scene b at 1 s; scene b pauses the tree from 2 s to 3 s.
export const game = {
  format: 1,
  name: 'Owners',
  main: 'scenes/a.scene.js',
  seed: 1,
  view: [640, 360],
};

export const autoload = { Beat: Sleeper };
