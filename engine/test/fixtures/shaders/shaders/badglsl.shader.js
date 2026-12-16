import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Bad GLSL' };

export default function material(p, { time }) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: time },
    vertexShader: /* glsl */ `
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      void main() {
        vec3 c = vec3(0.5) * glowLevel;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}
