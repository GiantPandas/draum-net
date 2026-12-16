// Raw DOM input: a game that listens to keys, the mouse, the wheel and pointer lock itself, as plain three.js code does.
export const game = { format: 1, name: 'Input raw', main: 'scenes/main.scene.js', seed: 1, view: [640, 360] };

// KeyR is bound to no action: the game reads it from its own keydown listener.
export const input = {
  right: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
  fire: ['mouse:left'],
};
