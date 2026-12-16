import { CharacterBody3D, Input } from 'draum';

/** Moves on the ground plane with left/right/forward/back, jumps with jump. */
export class Player extends CharacterBody3D {
  speed = 6;
  jumpSpeed = 7.5;
  coins = 0;

  physicsProcess(dt) {
    const dir = Input.getVector('left', 'right', 'forward', 'back');
    this.velocity.x = dir.x * this.speed;
    this.velocity.z = dir.y * this.speed;
    if (this.isOnFloor()) {
      if (Input.isActionJustPressed('jump')) {
        this.velocity.y = this.jumpSpeed;
        this.tree.playSound('jump');
      }
    } else {
      this.velocity.y += this.tree.gravity * dt;
    }
    this.moveAndSlide();
    // fell off the world: back to the start
    if (this.position.y < -10) {
      this.position.set(0, 1, 0);
      this.velocity.set(0, 0, 0);
    }
  }

  collect() {
    this.coins++;
    this.tree.ui.set('#coins', this.coins);
    this.tree.playSound('coin', { at: this.globalPosition });
    if (this.tree.getNodesInGroup('coin').length === 0) {
      this.tree.ui.show('#win', true);
      this.tree.quit('all coins');
    }
  }
}
