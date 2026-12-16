import { Node3D } from 'draum';

export class Picture extends Node3D {
  ready() {
    const img = new Image();
    img.onload = () => this.show(img);
    img.src = 'textures/logo.png';
    // decode() is a tracked load
    const pic = new Image();
    pic.src = 'textures/logo.png';
    pic.decode().then(() => this.show(pic));
    const icon = document.createElement('img');
    // habit-ok: raw-image
    icon.addEventListener('load', () => this.show(icon));
  }

  show() {}
}
