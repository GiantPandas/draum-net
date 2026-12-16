import { Area3D } from 'draum';

/** Spins in place; the player picks it up by touching it. */
export class Coin extends Area3D {
  ready() {
    this.on('bodyEntered', (body) => {
      if (body.name !== 'Player') return;
      this.removeFromGroup('coin');
      this.queueFree();
      body.collect();
    });
  }

  process(dt) {
    this.rotation.y += dt * 2.5;
  }
}
