import { Node3D } from 'draum';
import * as THREE from 'three';

export class Ground extends Node3D {
  async ready() {
    const remote = await new THREE.TextureLoader().loadAsync('https://example.com/grass.png');
    const local = await new THREE.TextureLoader().loadAsync('textures/grass.png');
    this.maps = [remote, local];
    // habit-ok: remote-url
    this.scores = await fetch(
      'https://example.com/scores',
    );
  }
}
