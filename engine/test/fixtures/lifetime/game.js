import { Board } from './scripts/board.js';
import { Keeper } from './scripts/keeper.js';
import { Radio } from './scripts/radio.js';
import { Saver } from './scripts/saver.js';
import { State } from './scripts/state.js';

// What lasts how long. hud: the scene reloads at 0.5 s and 1 s while the autoload keeps what it built and wrote.
// death and stale: a player that frees itself and reloads the scene from a one-shot. nodes: intervals, a reparented
// node, a freed node's signal handler and a changeScene to a scene that cannot be made. options: listener options and
// the errors of a listener and a handler. ctor: what constructors start. claims: which HUD changes are an autoload's.
// spawn: what a long scene adds and lets go is not held. state: the HUD of autoloads whose methods the scene calls, of
// code after an await and of a constructor. restart: a freed player's one-shot waits for a key. pause: an autoload's
// constructor's timer runs while the game is paused.
export const game = {
  format: 1,
  name: 'Lifetime',
  main: 'scenes/hud.scene.js',
  seed: 1,
  view: [640, 360],
};

export const autoload = { Keeper, Radio, Board, State, Saver };
