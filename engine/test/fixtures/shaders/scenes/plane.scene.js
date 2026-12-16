import { node, Node3D, MeshInstance3D, DirectionalLight3D, Camera3D } from 'draum';

// A plane drawn with a ShaderMaterial that moves with game time.
export default node(Node3D, { name: 'PlaneScene' }, [
  node(DirectionalLight3D, { name: 'Sun' }),
  node(MeshInstance3D, { name: 'Water', mesh: { shape: 'plane', size: [4, 4] }, shader: 'shaders/wave.shader.js' }),
  node(Camera3D, { name: 'Cam', position: [0, 3, 3], rotation: [-0.8, 0, 0] }),
]);
