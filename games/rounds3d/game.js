// The game header: a plain literal tools read without running it, plus input bindings and sounds.
export const game = {
  format: 1,
  name: 'Rounds 3D',
  main: 'scenes/main.scene.js',
  seed: 7,
  view: [1280, 720],
};

// Actions scripts read with Input.isActionPressed / getVector. Camera rotation is local cosmetics:
// each client's Q/E (or shoulder buttons) turn their own view; nothing about the camera is networked.
export const input = {
  left: ['KeyA', 'ArrowLeft', 'pad:lx-'],
  right: ['KeyD', 'ArrowRight', 'pad:lx+'],
  back: ['KeyS', 'ArrowDown', 'pad:ly+'],
  forward: ['KeyW', 'ArrowUp', 'pad:ly-'],
  jump: ['Space', 'pad:a'],
  fire: ['mouse:left', 'pad:rt'],
  camleft: ['KeyQ', 'pad:lb'],
  camright: ['KeyE', 'pad:rb'],
};

// ZzFX parameter lists (https://killedbyapixel.github.io/ZzFX/) — short blips for v1 juice.
// Parameter 0 is the buffer volume: the engine builds samples with buildSamples(), which skips
// ZzFX's 0.3 master scale, so anything above ~1 clips into a loud distorted blast. Keep ≤ 0.9.
export const sounds = {
  shoot: [0.6, , 520, 0.01, 0.03, 0.06, , 1.2, 9],
  hit: [0.7, , 240, 0.02, 0.05, 0.1, , 1.4, 11],
  die: [0.9, , 160, 0.03, 0.12, 0.3, , 0.9, 14],
  round: [0.8, , 1046, , 0.03, 0.18, 1, 1.4, , , 520, 0.05],
  win: [0.8, , 784, , 0.04, 0.25, 1, 1.2, , , 392, 0.06],
  pick: [0.7, , 660, , 0.02, 0.12, 1, 1.5, , , 880, 0.04],
};