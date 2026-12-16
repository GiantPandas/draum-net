// HUD and input footguns: a container with an id, camelCase styles, a held data-action button, a misspelt action.
export const game = { format: 1, name: 'Tooling HUD', main: 'scenes/main.scene.js', seed: 1, view: [640, 360] };

export const input = {
  jump: ['Space'],
  left: ['KeyA'],
  right: ['KeyD'],
  thrust: ['KeyW'],
  brake: ['KeyS'],
};

export const sounds = {
  jump: [1, 0.05, 300],
  coin: [1, 0.05, 900],
};
