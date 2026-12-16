import { node, Node3D, StaticBody3D, CollisionShape3D, MeshInstance3D, DirectionalLight3D, WorldEnvironment, Camera3D } from 'draum';
import * as THREE from 'three';
import { Wobble } from '../scripts/probe.js';
const stripes = new THREE.ShaderMaterial({
  vertexShader: `varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `varying vec3 vP; void main() { float s = step(0.5, fract(vP.x * 4.0)); gl_FragColor = vec4(mix(vec3(0.1,0.2,0.9), vec3(1.0), s), 1.0); }`,
});
export default node(Node3D, { name: 'World' }, [
  node(WorldEnvironment, { background: ['#8ec5f0', '#e8f2fa'], ambientEnergy: 0.6 }),
  node(DirectionalLight3D, { energy: 2.6, rotation: [-0.9, 0.4, 0] }),
  node(Camera3D, { name: 'Cam', position: [0, 4, 8], rotation: [-0.45, 0, 0] }),
  node(StaticBody3D, { name: 'Ground', position: [0, -0.5, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [20, 1, 20] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [20, 1, 20] }, material: { color: '#6f9e5a' } }),
  ]),
  node(MeshInstance3D, { name: 'Striped', position: [-2, 1, 0], mesh: { shape: 'sphere', radius: 0.8 }, material: stripes }),
  node(Wobble, { name: 'Wobble', position: [2, 1, 0], mesh: { shape: 'box', size: [1.5, 1, 1], segments: 16 } }),
]);
