// Shader footguns a plain run and check missed: GLSL that does not compile, a shader of the wrong kind for its node,
// uniforms with no value, shaders named only in scripts, and shaders that compile only with the game's lights, fog,
// instancing or skinning.
export const game = { format: 1, name: 'Tooling shaders', main: 'scenes/main.scene.js', seed: 2, view: [640, 360] };
