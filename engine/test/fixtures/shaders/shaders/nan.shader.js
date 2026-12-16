// The square root of a negative uniform: NaN on every pixel it draws.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'NaN' };

export default function material() {
  return new THREE.ShaderMaterial({
    uniforms: { uLevel: { value: -1 } },
    vertexShader: /* glsl */ `
      void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uLevel;
      void main() { gl_FragColor = vec4(vec3(sqrt(uLevel)), 1.0); }`,
  });
}
