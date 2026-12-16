import { Node3D } from 'draum';

// The score and lives for the whole game, shown in the HUD. The scene calls its methods, which run as its code: what
// they write in the HUD and start lasts through reloads. It ticks for the restart scene.
export class State extends Node3D {
  score = 0;
  lives = 3;
  pops = 0;
  addScore(n) {
    this.score += n;
    this.tree.ui.set('#points', this.score);
    this.emit('scored');
    // a pop that ends after the scene reloads
    setTimeout(() => this.pops++, 300);
  }
  loseLife() {
    this.lives--;
    this.tree.ui.set('#left', this.lives);
  }
  process() {
    this.emit('tick');
  }
}
