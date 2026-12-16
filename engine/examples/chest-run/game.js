// Chest Run: a short side-scrolling platformer. Run right, jump the gaps, ride the lift, open the chest.
export const game = {
  format: 1,
  name: 'Chest Run',
  main: 'scenes/level1.scene.js',
  seed: 1,
  view: [1280, 720],
  gravity: -24,
};

// Actions, never raw keys, in scripts. Keyboard: A/D or arrows, Space/W/Up to jump. Gamepad: stick or d-pad, A.
export const input = {
  left: ['KeyA', 'ArrowLeft', 'pad:lx-', 'pad:left'],
  right: ['KeyD', 'ArrowRight', 'pad:lx+', 'pad:right'],
  jump: ['Space', 'KeyW', 'ArrowUp', 'pad:a'],
};

// ZzFX parameter lists: [volume, randomness, frequency, attack, sustain, release, shape, shapeCurve, slide,
// deltaSlide, pitchJump, pitchJumpTime, repeatTime, noise, modulation, bitCrush, delay, sustainVolume, decay].
export const sounds = {
  jump: [0.8, , 280, 0.02, 0.06, 0.12, , 1.6, 12],
  coin: [1.4, , 1046, , 0.03, 0.18, 1, 1.4, , , 520, 0.05],
  checkpoint: [1.3, , 392, 0.02, 0.18, 0.35, 1, 1.5, , , 196, 0.09, 0.09],
  fall: [1, , 320, 0.02, 0.12, 0.35, 2, 1, -6],
  win: [1.6, , 523, 0.04, 0.45, 0.7, 1, 0.8, , , 262, 0.12, 0.16, , , , 0.08],
};
