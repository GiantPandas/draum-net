import { Node3D } from 'draum';

// module state: each page starts it fresh
let readies = 0;
let frames = 0;
// the page's size when the module loads: the game's view in every page
const moduleView = `${innerWidth}x${innerHeight}`;

function loop() {
  frames++;
  requestAnimationFrame(loop);
}

/**
 * Reads and writes localStorage and sessionStorage at ready, counts readies and animation frames in module state, and
 * keeps the page's size when the module loaded.
 */
export class Probe extends Node3D {
  best = '';
  runsBefore = '';
  seenBefore = '';
  readies = 0;
  framesAtReady = 0;
  frames = 0;
  moduleView = '';

  ready() {
    this.moduleView = moduleView;
    this.best = localStorage.getItem('best') ?? 'none';
    this.runsBefore = localStorage.getItem('runs') ?? 'none';
    this.seenBefore = sessionStorage.getItem('seen') ?? 'none';
    localStorage.setItem('runs', '1');
    sessionStorage.setItem('seen', 'yes');
    readies++;
    this.readies = readies;
    this.framesAtReady = frames;
    if (readies === 1) requestAnimationFrame(loop);
  }

  process() {
    this.frames = frames;
  }
}
