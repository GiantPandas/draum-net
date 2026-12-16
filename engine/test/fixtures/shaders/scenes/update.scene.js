import { node, Node3D, MeshInstance3D, DirectionalLight3D, Camera3D } from 'draum';

const box = { shape: 'box', size: [1, 1, 1] };

// Shaders with update(): one that pulses with time, one that throws after 0.5 s.
export default node(Node3D, { name: 'UpdateScene' }, [
  node(DirectionalLight3D, { name: 'Sun' }),
  node(MeshInstance3D, { name: 'Pulse', mesh: box, shader: 'shaders/pulse.shader.js', position: [-1, 0, 0] }),
  node(MeshInstance3D, { name: 'BadUpdate', mesh: box, shader: 'shaders/badupdate.shader.js', position: [1, 0, 0] }),
  node(Camera3D, { name: 'Cam', position: [0, 1.5, 4], rotation: [-0.35, 0, 0] }),
]);
