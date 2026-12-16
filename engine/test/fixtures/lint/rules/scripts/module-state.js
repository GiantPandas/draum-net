import { Node3D } from 'draum';

let score = 0;
const best = { value: 0 };

export class Counter extends Node3D {
  ready() {
    score += 1;
    // a module const changed in place
    best.value = Math.max(best.value, score);
    // habit-ok: module-state
    score++;
  }

  reset() {
    // a local with the same name
    let score = 0;
    score++;
    return score;
  }
}
