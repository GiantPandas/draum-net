// Static footguns: misspelt actions and sounds, and script fields named like Object3D or Node3D members.
export const game = { format: 1, name: 'Tooling lint', main: 'scenes/main.scene.js', seed: 1, view: [640, 360] };

export const input = {
  jump: ['Space'],
  left: ['KeyA'],
  right: ['KeyD'],
};

export const sounds = {
  jump: [1, 0.05, 300],
  coin: [1, 0.05, 900],
};
