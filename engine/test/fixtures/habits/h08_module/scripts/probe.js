import { Node3D, print } from 'draum';
// Habit: game state in module-level variables
let score = 0;
let lives = 3;
const enemiesKilled = [];
export class Probe extends Node3D {
  ready() {
    score += 10; lives -= 1; enemiesKilled.push(this.tree.time.toFixed(1));
    this.scoreSeen = score; this.livesSeen = lives;
    print('ready at', this.tree.time.toFixed(2), 'score', score, 'lives', lives, 'killed', enemiesKilled.join(','));
    if (lives > 0) this.tree.after(0.25, () => this.tree.reloadCurrentScene());   // "died: restart the level"
  }
}
