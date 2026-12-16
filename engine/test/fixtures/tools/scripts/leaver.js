import { CharacterBody3D, Input } from 'draum';

export class Wave {
  constructor(n) {
    this.n = n;
    this.hp = n * 10;
  }
}

/** Walks with the input, leaves for scenes/two.scene.js past x = 2, and sums a random number every tick. */
export class Leaver extends CharacterBody3D {
  waves = [new Wave(1), new Wave(2)];
  state = { current: new Wave(3), left: 2 };
  luck = 0;

  physicsProcess() {
    this.luck += Math.random();
    this.velocity.x = Input.getAxis('left', 'right') * 4;
    this.moveAndSlide();
    if (this.position.x > 2) this.tree.changeScene('scenes/two.scene.js');
  }
}
