// One script per habit rule: a site the rule finds, a near miss it leaves alone, and a site silenced with habit-ok.
export const game = {
  format: 1,
  name: 'Lint rules',
  main: 'scenes/main.scene.js',
  view: [1280, 720],
};

export const input = {
  left: ['KeyA'],
  right: ['KeyD'],
  forward: ['KeyW'],
  back: ['KeyS'],
  jump: ['Space'],
};
