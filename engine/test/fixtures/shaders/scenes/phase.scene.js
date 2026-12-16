import { node, Node3D, MeshInstance3D, Camera3D } from 'draum';

// Stripes whose update() adds up dt.
export default node(Node3D, { name: 'PhaseScene' }, [
  node(MeshInstance3D, { name: 'Stripes', mesh: { shape: 'plane', size: [4, 4] }, shader: 'shaders/phase.shader.js' }),
  node(Camera3D, { name: 'Cam', position: [0, 3, 3], rotation: [-0.8, 0, 0] }),
]);
