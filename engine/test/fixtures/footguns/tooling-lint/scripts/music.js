import { AudioStreamPlayer3D } from 'draum';

// Scripts of AudioStreamPlayer3D name their sound as a field, by assignment, or (empty) not at all.
export class Music extends AudioStreamPlayer3D {
  stream = 'theme';
  autoplay = true;

  ready() {
    this.stream = 'tehme';
    const later = () => {
      this.stream = 'cion';
    };
    later();
  }
}

export class Quiet extends Music {
  stream = '';
}
