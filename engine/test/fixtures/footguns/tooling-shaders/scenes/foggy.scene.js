import { node, Node3D, MeshInstance3D, WorldEnvironment, DirectionalLight3D, Camera3D } from 'draum';

// fog: true without three's fog uniforms, in a game with fog: three throws when it draws it.
export default node(Node3D, { name: 'Foggy' }, [
  node(WorldEnvironment, { name: 'Env', fog: { color: '#204060', near: 1, far: 30 } }),
  node(DirectionalLight3D, { name: 'Sun' }),
  node(MeshInstance3D, { name: 'Box', mesh: { shape: 'box', size: [1, 1, 1] }, shader: 'shaders/foggy.shader.js' }),
  node(Camera3D, { name: 'Cam', position: [0, 0.5, 4] }),
]);
