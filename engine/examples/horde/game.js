// Horde: a top-down arena survival game. One knight against a horde of thousands; the knight fires on its own.
export const game = {
  format: 1,
  name: 'Horde',
  main: 'scenes/arena.scene.js',
  seed: 7,
  view: [1280, 720],
  tickRate: 60,
};

export const input = {
  left: ['KeyA', 'ArrowLeft', 'pad:lx-'],
  right: ['KeyD', 'ArrowRight', 'pad:lx+'],
  forward: ['KeyW', 'ArrowUp', 'pad:ly-'],
  back: ['KeyS', 'ArrowDown', 'pad:ly+'],
};

// ZzFX: [volume, randomness, frequency, attack, sustain, release, shape, shapeCurve, slide, deltaSlide, pitchJump,
// pitchJumpTime, repeatTime, noise, modulation, bitCrush, delay, sustainVolume, decay, tremolo]
export const sounds = {
  fire: [0.35, 0.05, 740, 0.005, 0.02, 0.08, 1, 1.8, -32, , , , , 0.1],
  hit: [0.5, 0.15, 150, 0, 0.03, 0.14, 4, 2, -6, , , , , 1.4, , 0.1],
  hurt: [0.6, 0.1, 110, 0.01, 0.06, 0.22, 2, 1.2, -4, , , , , 0.6],
};
