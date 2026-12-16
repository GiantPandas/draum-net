import { Input, Node3D } from 'draum';

export class Pad extends Node3D {
  process() {
    const pads = navigator.getGamepads();
    this.connected = pads.length;
    this.jumping = Input.isActionPressed('jump');
    // habit-ok: gamepad
    this.first = navigator.getGamepads()[0];
  }
}
