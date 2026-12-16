import { node, Node3D, AudioStreamPlayer3D, Camera3D } from 'draum';
import { Mover, Noisy } from '../scripts/audio.js';

// A looping sound on a node that moves, sounds asked for by misspelt names, and one that plays.
export default node(Node3D, { name: 'Main' }, [
  node(Camera3D, { name: 'Cam', position: [3, 2, 6], rotation: [0, 0.4, 0] }),
  node(Mover, { name: 'Mover', position: [-4, 1, 0] }, [node(AudioStreamPlayer3D, { name: 'Beeper', stream: 'jump', loop: true })]),
  node(AudioStreamPlayer3D, { name: 'Coni', stream: 'coni', autoplay: true }),
  node(Noisy, { name: 'Noisy' }),
]);
