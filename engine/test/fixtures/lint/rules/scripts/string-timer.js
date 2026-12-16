import { Node3D } from 'draum';

export class Later extends Node3D {
  ready() {
    setTimeout('this.boom()', 500);
    setTimeout(() => this.boom(), 500);
    setInterval(`tick()`, 100); // habit-ok: string-timer
  }

  boom() {}
}
