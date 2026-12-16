import { CharacterBody3D, Input } from 'draum';

// Action and sound names: misspelt ones, known ones, recording names and names built at run time.
export class Player extends CharacterBody3D {
  speed = 4;

  physicsProcess(dt) {
    const dir = Input.getAxis('left', 'rigth');
    if (Input.isActionJustPressed('jmup')) this.tree.playSound('jmup');
    if (Input.isActionPressed('jump')) this.tree.playSound('jump', { at: this.globalPosition });
    if (Input.isActionPressed('key:Space') || Input.getActionStrength('pointer:down')) this.velocity.y = 1;
    const side = dir < 0 ? 'left' : 'right';
    if (Input.isActionPressed(`${side}`) || Input.isActionPressed(side)) this.tree.host.audio.play('boom');
    // habit-ok: unknown-action
    if (Input.isActionPressed('dash')) this.speed = 8;
    this.position.x += dir * this.speed * dt;
  }
}
