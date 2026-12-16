// The arena with 5000 enemies instead of 2000, to measure how the engine copes: draum run --scene scenes/stress.scene.js
import { arena } from './arena.scene.js';

export default arena({ horde: 5000 });
