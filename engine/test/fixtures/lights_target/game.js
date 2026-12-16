// Lights aimed by target and direction, and the cameras a game can draw from: a Camera3D that is freed, a raw camera,
// a raw camera made with the page's size, a square raw camera and a Camera3D a script projects through, a camera made
// after a load, no camera at all, raw lights with no light node, cameras and a light that are not the game's (a
// CubeCamera's, an asset's), and spot lights whose scripts declare their aim as a field.
export const game = {
  format: 1,
  name: 'Lights target',
  main: 'scenes/main.scene.js',
  seed: 1,
  view: [1280, 720],
};
