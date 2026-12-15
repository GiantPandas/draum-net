// The game header: a plain literal tools read without running it, plus input bindings and sounds.
export const game = {
  format: 1,
  name: 'Coin Rally',
  main: 'scenes/main.scene.js',
  seed: 7,
  view: [1280, 720],
};

// Actions scripts read: Input.getVector('left', 'right', 'forward', 'back').
export const input = {
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
};

export const sounds = {};