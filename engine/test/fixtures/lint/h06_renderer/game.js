// The game: its header (a plain literal, read by tools without running it), input actions, sounds and autoloads.
export const game = {
  format: 1,
  name: 'Starter',
  main: 'scenes/probe.scene.js',
  seed: 1,
  view: [1280, 720],
};

// Actions, never raw keys, in scripts: Input.isActionPressed('jump'). Bindings are KeyboardEvent.code values,
// mouse:left, and gamepad inputs like pad:a or pad:lx- (left stick left).
export const input = {
  left: ['KeyA', 'ArrowLeft', 'pad:lx-'],
  right: ['KeyD', 'ArrowRight', 'pad:lx+'],
  forward: ['KeyW', 'ArrowUp', 'pad:ly-'],
  back: ['KeyS', 'ArrowDown', 'pad:ly+'],
  jump: ['Space', 'pad:a'],
};

// ZzFX parameter lists (https://killedbyapixel.github.io/ZzFX/) or sound files in the game folder.
export const sounds = {
  coin: [1.4, , 1046, , 0.03, 0.18, 1, 1.4, , , 520, 0.05],
  jump: [0.8, , 280, 0.02, 0.06, 0.12, , 1.6, 12],
};
